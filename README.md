# New Years Resolution Bingo

A social web app that turns New Year’s resolutions into a shared bingo game. Friends create 25 resolutions, rate difficulty, post “tweet-style” progress updates tied to specific bingo tiles, and receive AI-assisted momentum indicators (🟢/🟡/🔴 with intensity based on strength of evidence).

## Why this exists

This project is built as an end-to-end learning build to develop practical, industry-relevant software engineering skills:
- full-stack architecture (React + FastAPI),
- relational data modeling (PostgreSQL),
- async backend patterns (async SQLAlchemy),
- secure authentication (httpOnly cookies, refresh rotation, CSRF),
- and applied AI in a product feature (interpretable progress signals).

## Core Features

- **Groups + invitations**: private friend groups with membership-based authorization
- **Bingo cards**: each user creates 25 resolutions → a 5×5 card is generated
- **Difficulty ratings**: friends rate each resolution from 1–10 → “hardest goals” leaderboard
- **Social feed**: updates appear in a group feed and must be tied to a specific resolution/tile
- **Tags**: per-group user-created tags with seeded defaults (for resolutions + updates)
- **AI progress signal**: updates are classified as:
  - 🟢 forward progress
  - 🟡 mixed/stagnant
  - 🔴 regression
  - with **color intensity** reflecting aggregated strength from recent updates

## Architecture

**Backend**
- FastAPI (Python)
- PostgreSQL
- async SQLAlchemy + Alembic migrations
- Auth: httpOnly cookie-based access + refresh tokens with refresh rotation
- CSRF: double-submit token flow for state-changing requests

**Frontend**
- React + TypeScript
- Redux Toolkit + RTK Query
- Responsive UI (mobile-friendly)

Detailed architecture in architecture.md (see below)

## Repo Structure
```
resolution-bingo/
├── backend/
│   ├── app/
│   │   ├── main.py
│   │   ├── core/          # config, security, settings
│   │   ├── db/            # async engine, session
│   │   ├── models/        # ORM models
│   │   ├── api/           # routers (auth, groups, updates, etc.)
│   │   └── services/      # AI logic, scoring, helpers
│   ├── alembic/
│   ├── tests/
│   └── .env.example
│
├── frontend/
│   ├── src/
│   │   ├── app/           # Redux store
│   │   ├── features/      # slices + RTK Query APIs
│   │   ├── components/
│   │   ├── pages/
│   │   └── styles/
│   └── vite.config.ts
│
├── docs/
│   ├── architecture.md    # detailed archictecture
│   └──  day-logs/
│       ├── day-01.md
│       ├── day-02.md
│       └── ...
│
├── docker-compose.yml
├── README.md
└── .gitignore
```

## Local Development

### Prerequisites
- Docker + Docker Compose
- Python 3.11+ (recommended)
- Node 18+ (recommended)

### 1) Start Postgres
```bash
docker compose up -d
```

### 2) Backend
```bash
cd backend
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt  # or install packages manually during early dev
uvicorn app.main:app --reload --port 8000
```

### 3) Frontend
```bash
cd frontend
npm install
npm run dev
```

Backend health check:
* ```GET http://localhost:8000/health```

## Security Notes (high level)
* Tokens are stored in **httpOnly cookies** to reduce XSS token theft risk.
* Refresh tokens are **rotated** on use to reduce replay risk.
* CSRF is mitigated via **double-submit tokens** for all state-changing requests.
* All group data access is protected by **membership checks**.

## Learning Notes
Daily learning notes are kept in:
* ```docs/day-logs/day-01.md```
* ```docs/day-logs/day-02.md```
* ...

These logs capture design decisions, tradeoffs, and implementation details to make the project reusable as a reference for future builds.

## Roadmap/Future Improvements
* Media uploads via object storage + signed URLs
* Background jobs for weekly summaries / reminders
* Notifications (email first; push notifications later)
* Caching for tile status aggregation
* Accessibility mode (icons/patterns for colorblind support)