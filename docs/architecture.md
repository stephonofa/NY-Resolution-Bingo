# System Architecture — Resolution Bingo

This document describes the high-level architecture of the Resolution Bingo project,
including backend, frontend, database, and AI integration. It also explains *why*
each architectural decision was made and how the system is expected to evolve.

---

## 1. High-level overview

Resolution Bingo is a full-stack web application composed of three primary layers:

1. **Client (Frontend)** — React application responsible for UI and user interaction
2. **API (Backend)** — FastAPI service handling authentication, business logic, and AI integration
3. **Data Layer** — PostgreSQL database accessed via async SQLAlchemy

All communication between frontend and backend happens over HTTP using JSON, with
authentication handled via secure cookies.

---

## 2. Frontend architecture

### Technology
- React + TypeScript
- Redux Toolkit
- RTK Query for server-state management
- Vite for development and bundling

### Responsibilities
The frontend is responsible for:
- Rendering bingo cards, feeds, and leaderboards
- Managing UI state (filters, modals, forms)
- Fetching and caching server data via RTK Query
- Sending authenticated requests using cookies
- Rendering AI-derived signals (tile color + intensity)

### State management model
State is intentionally split:

- **Server state** (data from the backend):
  - Users, groups, resolutions, updates, ratings
  - Managed by RTK Query (normalized, cached, refetched automatically)

- **Client/UI state**:
  - Selected filters, open dialogs, local form inputs
  - Managed by Redux slices or local component state

This separation avoids overloading Redux with ephemeral UI concerns while still
centralizing data that needs consistency.

---

## 3. Backend architecture

### Technology
- FastAPI (async)
- async SQLAlchemy + asyncpg
- Alembic for schema migrations

### Core responsibilities
The backend is the *source of truth* for:
- Authentication and authorization
- Group membership and permissions
- Bingo card generation
- Feed aggregation
- AI-based progress classification
- Derivation of tile status (color + intensity)

The backend intentionally computes **semantic signals** (e.g., progress direction
and strength), leaving the frontend to focus on presentation.

---

## 4. Authentication & security model

### Cookie-based authentication
- Short-lived **access tokens** stored in httpOnly cookies
- Long-lived **refresh tokens** stored in httpOnly cookies
- Refresh tokens are **rotated on use** to mitigate replay attacks

Cookies are preferred over localStorage to reduce XSS risk.

### CSRF protection
Because cookies are automatically attached by browsers:
- State-changing requests (POST/PUT/DELETE) require a CSRF token
- A double-submit token pattern is used:
  - Backend issues a CSRF token
  - Frontend includes it in an `X-CSRF-Token` header
  - Backend verifies it matches the expected value

### Authorization
All access to group-scoped resources requires:
- Authentication (valid access token)
- Explicit membership checks (user belongs to group)

Authorization logic lives in reusable FastAPI dependencies.

---

## 5. Database architecture

### Core entities
- `users`
- `groups`
- `group_members`
- `resolutions`
- `bingo_cards`
- `bingo_tiles`
- `ratings`
- `updates`
- `tags`
- `resolution_tags`
- `update_tags`
- `refresh_sessions`

### Design principles
- Explicit join tables for many-to-many relationships
- Database-level constraints for correctness (e.g., unique ratings per user)
- No business logic encoded purely in the frontend

Alembic migrations are the authoritative record of schema evolution.

---

## 6. Feed and update flow

1. User submits an update tied to a specific resolution
2. Backend validates:
   - user authentication
   - group membership
   - resolution ownership / visibility
3. Update is stored in the database
4. AI service classifies the update:
   - direction: forward / stagnant / backward
   - magnitude: 0–1
5. Backend aggregates recent updates for the resolution
6. Backend computes:
   - base color (green / yellow / red)
   - strength (0–1)
7. API response returns semantic status to frontend
8. Frontend renders color + intensity

This keeps the AI and aggregation logic centralized and consistent.

---

## 7. AI integration philosophy

AI is used **only where it adds interpretable value**:

- Classifying progress direction
- Estimating strength of contribution
- Producing short rationales (optional)

AI outputs are:
- Structured (JSON)
- Stored for auditability
- Never trusted blindly (they inform, not enforce)

This design avoids opaque or gimmicky AI usage.

---

## 8. Scalability & future evolution

Planned or possible future improvements:
- Background workers for AI processing (Celery / task queue)
- Caching tile status to reduce recomputation
- Notification system (email → push notifications)
- Native mobile client (same backend APIs)
- Role-based permissions within groups

The current architecture is intentionally modular to support these extensions
without major refactors.

---

## 9. Non-goals (for now)

- Real-time WebSocket updates
- Native mobile app during initial build window
- Heavy ML training or on-device inference

These are deferred to keep the learning scope focused and achievable.

---

## 10. Key architectural takeaways

- Separate **meaning** (backend) from **presentation** (frontend)
- Centralize security and authorization server-side
- Prefer simple, explicit data models over clever abstractions
- Treat migrations and config as first-class citizens

This architecture is designed to be both *educational* and *production-adjacent*.
