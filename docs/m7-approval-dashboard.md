# M7: approval dashboard and shared admin login

What it is: a private admin area (`/dashboard`, `/topics`) behind ONE login that every engine's screens will share.
Engine 1 gets its first screens: the shortlist with approve / reject / defer / reopen, and a control panel.

## Setup (once)
1. Choose an admin passphrase (12+ characters) and a signing secret (32+ random characters, for example
   `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`).
2. Set `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `AUTH_SECRET` in `.env.local` AND in the Vercel project settings.
3. `npm run db:init` creates the new `authAttempts` collection and its indexes (idempotent; safe on a live database).
4. `npm run env:check` shows `auth` as OK. If it only warns, login stays closed.
5. Open `/login`. Sessions last 8 hours. Changing `AUTH_SECRET` or `ADMIN_EMAIL` signs everyone out.

## Using it
- **Dashboard:** pause or resume Engine 1, start a full or a small test run, see spend and SERP credits, recent runs, and a
  Resume button on any unfinished run (it sends the same run key again; the pipeline fills only what is missing).
- **Topics:** every shortlisted topic with score reasons, evidence, competition proxy, sources and the model relevance.
  Approve (starts the Phase B trigger event), Defer (30 days), Reject (90 days), each with an optional note.
  Under "Recent decisions" a rejected or deferred topic can be Reopened (a note is required): this is the human override
  from the registry rules, so one wrong click never blocks a topic with no way back.

## How the decisions are made safe
- Rules live in plain TypeScript (`src/engines/research/approval`), not in the page. Allowed: shortlisted to approved,
  rejected or deferred; rejected or deferred back to shortlisted. Everything else is refused.
- The write is conditional on the status that was read, so a double click, an old tab or two tabs cannot apply a decision
  twice or overwrite a newer one. Each change appends `{from, to, at, by: "admin", note}` to `statusHistory`, which is what
  registry rule R6 reads for its cooldowns (tests prove this contract).
- Approve emits `engine1/topic.approved`. The database status is the truth; if Inngest is unreachable the topic stays
  approved and the page says so. Until M8 exists the event has no listener.

## Security model
- Every page, layout, route handler and server action under the admin area calls `requireAdmin()`. A test
  (`tests/unit/admin-guard.test.ts`) fails when a file forgets it, so Engine 2 to 4 screens cannot ship unprotected.
- Cookie: signed (HMAC-SHA256), `HttpOnly`, `SameSite=Lax`, `Secure` in production, 8 hour life, bound to the admin email.
- Login: constant-time comparison; at most 5 wrong attempts per client in 15 minutes (stored as hashed client keys with a
  TTL, never raw addresses); fails closed when the database is unreachable (even the right password does not sign in).
- Untrusted text (keywords, sources, notes) is rendered as text; links are only `http(s)`; notices come from a closed list.

## Adding a screen for Engine 2, 3 or 4
Create `src/app/(admin)/<name>/page.tsx`, call `await requireAdmin()` at the top of the page and of every server action
(files named `actions.ts`), and move its entry from `SOON` to `NAV` in `src/app/(admin)/nav.ts`. Run `npm run test`.

## Known limits (deliberate for now)
- One shared admin identity. Replacing it with Auth.js or Better Auth later only means changing `src/lib/auth/session.ts`.
- No per-user audit trail beyond `by: "admin"` and the settings `updatedBy`.
- The packet preview and editing screens arrive with M8.
