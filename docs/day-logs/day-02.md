# Day 2 — Secure Auth (Cookies), Refresh Rotation, CSRF

## Date
- 2025-12-22

## Goals for today
- [ ] Async SQLAlchemy session working end-to-end
- [ ] Register / login / logout / refresh endpoints
- [ ] httpOnly cookies for access + refresh
- [ ] Refresh token rotation stored in DB
- [ ] CSRF protection for state-changing requests
- [ ] Frontend auth wiring with credentials included

## What I built (facts only)
- Backend auth:
  - Endpoints added: ______________________
  - Cookie names + lifetimes: ______________________
  - JWT claims used: ______________________
- DB changes:
  - Tables added (e.g., refresh_sessions): ______________________
  - Constraints/indexes: ______________________
- CSRF:
  - How token is issued: ______________________
  - How token is validated: ______________________
- Frontend:
  - RTK Query baseQuery config: ______________________
  - Login/logout flow: ______________________
  - Protected call tested (e.g., /me): ______________________

## Security concepts learned (reusable)
### Cookie settings
- httpOnly means: ______________________
- Secure means: ______________________
- SameSite means: ______________________
- What I used in dev vs prod: ______________________

### Refresh rotation
- Threat model it prevents (in 1–2 sentences): ______________________
- What data I store server-side: ______________________
- Rotation steps: ______________________

### CSRF flow
- Why cookies require CSRF mitigation: ______________________
- Double-submit approach summary: ______________________
- What requests require CSRF check: ______________________

## Tests I ran (even manual)
- Register works: [ ] yes / [ ] no
- Login sets cookies: [ ] yes / [ ] no
- Refresh rotates cookie + invalidates old: [ ] yes / [ ] no
- CSRF blocks missing/invalid token: [ ] yes / [ ] no
- Frontend can call protected endpoints: [ ] yes / [ ] no

## Bugs / gotchas encountered
- Issue: ______________________
  - Root cause: ______________________
  - Fix: ______________________

## Next steps (Day 3)
- [ ] Groups + invite codes
- [ ] Membership authorization dependency
- [ ] Seed default tags per group

## Notes / references
- ______________________