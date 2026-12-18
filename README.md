# ClearSpeak — Technical English Tutor

A responsive Technical English tutor for professional communication and multinational-company workplace scenarios. It uses a royal-violet and pastel-lavender glassmorphism design, with a Node API layer backed by Supabase.

## Run locally

Install Node.js 20 or later, copy `.env.example` to `.env.local`, fill in the Supabase values, then run:

```sh
node dev-server.js
```

Open `http://localhost:3000`. The app uses browser speech features where supported; Google Fonts load when internet access is available, with system-font fallbacks.

## Supabase and Vercel setup

1. Create a Supabase project and run every migration in `supabase/migrations/`, in date order.
2. Run the private file `private-data/seed-private.sql` in that SQL Editor to add the three authorized administrators and the CSE-D roster (register numbers CS209–CS266). This file is local and git-ignored; it is not part of the public repository.
3. Create all three allowlisted admin Auth users from Supabase Dashboard → Authentication → Users. Do not enable public account creation in the tutor app.
4. Set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in `.env.local`. The backend checks admin access through the signed-in user's JWT and Supabase row-level security. For local session caching, set a random `CLEAR_SPEAK_SESSION_SECRET` in `.env.local`; keep it server-only and out of Git.
5. For Vercel, import the GitHub repository and set the same two Supabase environment variables plus a unique, sensitive `CLEAR_SPEAK_SESSION_SECRET` in the project settings. Redeploy after setting them.
6. Set `APP_URL` to the deployed ClearSpeak URL in Vercel (defaults to `https://clearspeak-phi.vercel.app`) and add it, plus `http://localhost:3000/**` for local development, to Supabase Authentication → URL Configuration → Redirect URLs. Recovery links return to ClearSpeak so users can set a new password.

Only the three allowlisted accounts can manage settings, lessons, publishing, student email links, and attendance.

Administrators and students can start password recovery from their sign-in forms. Supabase sends the recovery link to the account email; the app accepts a new password only through the short-lived recovery token.

## Privacy and password security

The app's [Privacy Policy](privacy.html) describes the account, roster, attendance, task, and browser speech data used by ClearSpeak. The college should confirm its official privacy contact and record-retention schedule before treating this page as its formal institutional notice.

Passwords are handled by Supabase Auth and are not stored by ClearSpeak. Supabase leaked-password screening requires a Pro plan or above; the connected project is currently on the Free plan, so the setting cannot be enabled without a plan change. See [Supabase password security](https://supabase.com/docs/guides/auth/password-security).

## Class-size readiness

The app uses Vercel serverless API routes and Supabase's REST API with row-level security; it does not open a direct database connection per student. Vercel documents function concurrency far above a 60–70 student class ([function limits](https://vercel.com/docs/functions/limitations)). ClearSpeak verifies Supabase sessions at sign-in and token refresh, then uses a short-lived, HTTP-only server-signed session to avoid an Auth user lookup on every API call. Supabase still rate-limits password sign-ins and token refresh by IP, so a single campus login burst can briefly receive 429 responses ([Auth rate limits](https://supabase.com/docs/guides/auth/rate-limits)); the app retries these with backoff and preserves student sessions. RLS auth-claim policies are optimized to evaluate claims once per statement. For the smoothest start, students should sign in a few minutes before class.

## Student access

An administrator links each student's college email to their roster row in Attendance. The project owner then creates the matching email/password user in Supabase Dashboard → Authentication → Users. Students sign in through **Student login**. The app admits only active roster-linked emails. Students can view the published task(s) scheduled for the current day and submit a typed response; they cannot edit the syllabus, schedule, roster, or attendance. Student submissions are protected by row-level security.

## Included features

- Administrator sign-in, class and syllabus settings, lesson scheduling, and course publishing
- Present/absent attendance tracking
- Beginner, Medium, and Advanced practice
- Listening, speaking, reading, and writing modules
- British and American English voice selection
- Topic-paced listening with on-screen Beginner words, playback controls, and a five-minute activity
- One-question-at-a-time tests and completion feedback
- Official 23ENP101 Professional Communication syllabus, with MNC scenarios as supplemental practice

The app does not connect to a live AI service; speech and feedback are handled by browser features and local rules.

See [`docs/technical-english-tutor-brief.md`](docs/technical-english-tutor-brief.md) for the course outline and product requirements.
