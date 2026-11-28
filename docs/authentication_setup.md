# Authentication and database setup

P10.02 completed all 12 live verification checks as reported by the operator, including two-account sign-in, sessions, CRUD, RLS isolation, ownership protection, and logout. P11 adds a personal dashboard, analysis history, display name, and explicit saving. Public pages and the Analyzer remain accessible to guests. FastAPI does not authenticate requests in this phase. PostgreSQL Row Level Security controls access to account data.

## Configure the test instance

1. Use Node.js 22 or newer. The frontend pins the official `@supabase/supabase-js` SDK.
2. When approved, copy `frontend/.env.example` to `frontend/.env.local` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. Use an HTTPS project origin (HTTP is accepted only on loopback) and a browser-safe `sb_publishable_` key. Never put a secret key, service-role token, database password, or OAuth client secret in a `VITE_*` variable.
3. In **Authentication â†’ URL Configuration**, set the local Site URL to `http://localhost:5173` and add the exact redirect URL `http://localhost:5173/auth/callback`. Use `localhost` consistently in the initiating browser. If you deliberately use a different host or port, allow that exact callback as well and initiate the flow from that origin. Serve the frontend shell on direct callback requests. Email OTP codes can be entered in a different browser or device. The retained PKCE callback fallback requires opening the link in the same browser and profile that initiated the flow because the verifier is stored there. Ordinary email/password login does not use this redirect.
4. Keep email registration disabled until a verified SMTP sender is configured and confirmation delivery works. Keep public signups disabled in Supabase until the registration policy is approved. The frontend flag controls this interface only. Configure provider and signup restrictions on the server. Enable email/password sign-in for approved accounts as needed.
5. For future Google setup, create a Web application OAuth client in the approved Google project. Add `http://localhost:5173` as a development JavaScript origin and copy the exact **Supabase provider callback URL** from the Google provider settings into Google's authorized redirect URIs. It normally ends in `/auth/v1/callback` on the Supabase project origin. The ShotSutra callback in step 3 belongs in Supabase's redirect list. Keep the provider disabled for this phase. After separate approval, set the OAuth client credentials in Supabase only, test with eligible accounts, and then enable the frontend Google switch. Google sign-in can create accounts when server-side signups are open.
6. Keep `VITE_EMAIL_REGISTRATION_ENABLED=false` in `.env.example` and production until confirmation is required in Supabase, SMTP delivery is verified in a live inbox, and public registration has explicit approval. The current Gmail SMTP setup has passed a recovery request, but actual inbox delivery has not been verified. Restart Vite or rebuild after changing any frontend setting.

References: [API keys](https://supabase.com/docs/guides/api/api-keys), [Google sign-in](https://supabase.com/docs/guides/auth/social-login/auth-google), [SMTP](https://supabase.com/docs/guides/auth/auth-smtp), [PKCE](https://supabase.com/docs/guides/auth/sessions/pkce-flow), and [RLS](https://supabase.com/docs/guides/database/postgres/row-level-security).

## Email OTP templates and account flows

In the Supabase Dashboard, open **Authentication → Email Templates**. Change **Confirm signup** to send the one-time code using `{{ .Token }}` rather than linking with `{{ .ConfirmationURL }}`. A minimal body is:

```text
Your ShotSutra verification code is: {{ .Token }}

Enter this code in ShotSutra to verify your email. If you did not request this, you can ignore this message.
```

Change **Reset Password** to use the same token variable instead of a confirmation link. A minimal body is:

```text
Your ShotSutra password reset code is: {{ .Token }}

Enter this code in ShotSutra to verify your password reset. If you did not request this, you can ignore this message.
```

Do not add account details or credentials to either template. In **Authentication → Providers → Email**, set the OTP length and expiry according to the approved project policy; the frontend accepts the configured token without assuming a particular length. Supabase enforces verification, expiration and sending rate limits.

- Registration collects display name, email, password and confirmation. It sends the display name as Supabase signup user metadata. The email code is verified with `verifyOtp` type `email`; recovery uses type `recovery`. After signup verification, the name is saved through the existing owner-scoped profile adapter. Resend uses Supabase's signup resend API and a short UI cooldown. Public registration remains disabled by default. See the [Supabase JavaScript `verifyOtp` reference](https://supabase.com/docs/reference/javascript/auth-verifyotp).
- Forgot Password always advances with the same generic response whether or not an account exists. After a recovery request, the code is verified with `verifyOtp` type `recovery`. The reset form is available only after Supabase emits `PASSWORD_RECOVERY`; an ordinary session, router state or URL parameters do not qualify. Expired and invalid codes can be replaced by requesting a new code.
- The older PKCE email-link callback remains available for compatibility. Callback processing is initialized by the Supabase SDK after auth events are subscribed; the app does not exchange the code a second time. Callback query and fragment values are removed after processing. Link-based PKCE fallback links must be opened in the initiating browser/profile. OTP codes can be read on one device and entered on another.
- Account settings continues to verify the current password before updating it. Do not share OTP codes or callback URLs. App code does not log or write OTPs or passwords to storage. The existing Supabase SDK persists authenticated sessions as configured; app code does not separately store auth tokens. Callback parameters are removed after processing. Keep privileged project keys outside all `VITE_*` variables.

## Focused verification

From `frontend`, run `npm run build` and `node --test tests/authentication.test.cjs`. These checks use mocks and do not contact Supabase or send email. Live inbox delivery, confirmation, recovery and password changes require a separately approved manual check with a disposable account. Do not use a real account password in automated tests.

## Database review

The operator reports that `20261128000100_profiles.sql` and `20261128000200_analyses.sql` were applied manually in the existing project, with RLS enabled and seven owner policies visible. Do not reapply these migrations to that project. A manual SQL Editor run may leave migration history empty. Reconcile history with the actual schema before the first CLI migration push. Only apply the two files in order to an approved fresh project.

Profiles and saved analysis metadata are separate tables owned by UUIDs from `auth.users`. A privileged auth-user deletion cascades to both tables. Ownership and timestamps are database assigned. Profiles allow edits to the display name only. Analysis rows are insert/read/delete only for their owners and contain no videos, filenames, frames, or heatmaps. The dashboard uses exact counts across all saved history. The history view requests 12 rows at a time. Saved metadata is client-submitted and is not a certified model result. When a guest chooses to sign in to save, the tab retains a metadata-only draft for up to ten minutes. The draft is consumed when the authenticated Analyzer opens and still requires a save click. If a save response is lost, check history before retrying because the schema has no idempotency key.

## P10.02 checks and manual setup

From `C:\ShotSutra\frontend`, run `node scripts/verifySupabase.mjs` for read-only checks. P10.02 confirmed live settings and anonymous denial. The operator configured the redirect settings and reported passing authenticated verification. Google PKCE and public email registration remain disabled.

1. The operator configured the Site URL and callback above. Keep public signups, anonymous users, manual linking and Google disabled, and keep email confirmation enabled.
2. Use the two confirmed disposable accounts created by the operator. Keep credentials out of chat, scripts, files, and shell history.
3. In an interactive VS Code PowerShell terminal in `C:\ShotSutra\frontend`, run `.\scripts\verifySupabase.ps1` for SDK login, persistence, refresh, and logout. Emails are visible locally and passwords are masked. Paste one value at a time, then press Enter. Avoid clipboard text that includes a trailing newline. The runner preserves password whitespace and punctuation. Credentials and test sessions stay in process memory. Share only result lines.
4. With explicit approval for remote table writes, run `.\scripts\verifySupabase.ps1 -SyntheticWrites`. The runner checks ownership and deletes only rows it identifies as test-created. It stops if the owner already has a profile. If an interrupted insert never returns its ID, inspect the disposable account before retrying. Auth-user deletion and cascade checks are separate.
5. In a fresh browser profile, visit `/account` as a guest and verify the sign-in redirect. Sign in, reload, allow the session to refresh, switch to the second account, and sign out. Revisit `/account` and verify that it redirects while the guest Analyzer remains accessible. Verify email confirmation and Google PKCE separately if those flows are later approved and enabled.

## Before public registration

- Define account eligibility and whether youth accounts are offered. Document age requirements and parent or guardian consent where applicable. Review the actual audience and relevant rules before opening signups.
- Publish an age-appropriate privacy notice covering account fields, authentication providers, analysis metadata, upload handling, and the purposes for each. Clarify consent requirements for footage showing other players, including minors.
- Define retention, deletion, and backup expiry for accounts and saved metadata, including an account deletion workflow and a support route. SQL cascading deletes do not remove a provider account or historical backups.
- Before enabling hosted auth, review browser session storage and XSS controls, provider settings, redirect allowlists, confirmation and recovery flows, abused-signup controls, and log redaction. The frontend holds user identity in memory and keeps the protected subtree scoped to the signed-in user. The SDK manages browser session persistence.
- Follow the remaining [deployment readiness requirements](deployment_readiness.md) and keep public registration disabled until these decisions are implemented.

