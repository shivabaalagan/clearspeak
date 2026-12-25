# ClearSpeak English lab

ClearSpeak is a private 23ENP101 Professional Communication classroom for colleges. It uses a Node.js backend, Supabase Auth and PostgreSQL row-level security. A local T5 language model proposes grammar edits. Browser speech synthesis, optional speech recognition and separate quick feedback support workplace English practice. There is no paid inference API.

## Run and test

Use Node.js 24 with npm. The server uses Node built-ins. The AI feature needs the static assets prepared by the build.

1. Copy `.env.example` to `.env.local` in a private development copy. Supply `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and a long random server-only `CLEAR_SPEAK_SESSION_SECRET`. Use an isolated Supabase test project. Never commit credentials, exported data or rosters.
2. Run `npm install --ignore-scripts` and `npm run build` to validate the page and package the AI files in `public/`. Internet access is needed at build time. Run `npm test` to exercise the handlers with simulated Supabase responses. The 70-session check simulates simultaneous sign-in, reading, submission and reopening of separate answers without real credentials, database or network.
3. Run `node dev-server.js` from this directory and open http://localhost:3000. Opening index.html directly cannot run the API. The local server binds to loopback by default.
4. For Vercel, use the repository root and the build settings in vercel.json. Set the same three variables per environment. Set `APP_URL` to the canonical HTTPS origin for your deployment. Configure Supabase's Site URL and recovery redirect for that origin including `/?auth=recovery`. Use a separate test project for previews. Keep the server secret stable across instances.
5. For another Node host, run the same build and start command, set `NODE_ENV=production`, `HOST` and `PORT`, terminate HTTPS at a trusted reverse proxy and apply connection limits and monitoring. Never serve the repository root through a file server. Use a host whose terms allow the intended use.

## Database installation

For a **new empty database** apply the SQL in supabase/migrations in order. For an existing database, compare migration contents and the hosted history first. Early local filenames can have different timestamps from the hosted versions. Never rerun the initial migrations on the existing classroom.

The first course is created by the initial schema. In a new installation, the operator can privately seed the three approved addresses against that course before any further workspace exists. Replace the placeholders first. Do not store a populated copy in Git.

```sql
insert into public.admin_allowlist(email,workspace_id,can_provision)
select lower(a.address), c.workspace_id, true
from public.course_settings c
cross join (values ('first@example.invalid'), ('second@example.invalid'), ('third@example.invalid')) a(address)
where (select count(*) from public.course_settings)=1;
```

Each user also needs a confirmed Supabase Auth account for the same email. Configure and test invitation and reset delivery with an approved sender. The app never needs a service-role key. Only operators with direct database access can change the three platform roles. The application never grants platform access to new college admins.

## Open a classroom

1. A platform admin signs in and opens **Class & syllabus → Create a college workspace**. Enter the institution, class and its first administrator's unique email. Verify the details before confirming. This reserves the email and leaves your own class selected. It sends no mail and grants no access to the other college's records.
2. An authorised Supabase operator uses **Authentication → Users** to invite the appointed administrator if no verified account exists yet. Test the link on the intended HTTPS origin. Use an approved SMTP provider for external recipients. Do not give college admins console access. There is one class per workspace and one workspace per account.
3. The college admin signs in and opens **Attendance → Add learners or link emails in bulk**. Download the existing CSV, fill in verified addresses and select the CSV or paste the rows from a spreadsheet. Use **Show missing emails** to check incomplete records. Class readiness reports linked addresses only. Confirm account activation separately in Supabase. The columns are registerNumber, name and email. Names must match for existing register numbers. Imports are atomic and support up to 250 rows at a time. Use Save email on one row to correct an address or clear it to remove sign-in access. Verify who owns the new address first.
4. The operator provisions the matching Auth accounts. Linking an address alone does not create an Auth account. Keep public sign-up disabled. Verify a learner can sign in, and check recovery delivery before the lab session. Avoid sending a full class of invitations at once without checking mail quotas.
5. In **Class & syllabus** choose the accent and level and save. Choose a topic or test, date and time in India. Review the example text and edit the instructions for your lesson. Use **Add topic to schedule**, check the drafts, then **Publish schedule & start course**. Subsequent changes require **Publish schedule updates**. Publishing releases all drafts at their scheduled times. Pause the course to close access while preserving work.
6. Learners sign in separately and refresh their tasks. The database checks the active course, the calendar day in Asia/Kolkata, release time, publication and membership for each task. A response can be submitted once. The beginner quiz allows three submissions, each medium quiz one. The latest score is retained. Use these as practice assessments, since their fixed question banks are part of the project.
7. Under **Attendance**, select a date and mark Present or Absent. Save changes before changing dates or exporting. Review submissions for the selected day. Sign out on shared computers and remove any downloaded class files in accordance with college policy.

## Release checks

- Rehearse migrations in a separate test database. Check an anonymous visitor, a learner, a college admin and a platform admin in two colleges. Verify the same register number can be reused by another college without crossing data boundaries. Check paused, future, completed and duplicate submissions.
- Check the sign-in page, both portals, one password reset and one invitation on the final domain. Test speech playback, microphone consent, denied microphone access and the typing fallback on the actual lab browser.
- Rehearse the full 70-seat class with separate authorised test accounts in staging. Measure sign-in, task loading, attendance writes and submission latency, HTTP errors and provider rate limits. The offline test does not establish live capacity.
- Verify backups and practice a restore. Take a backup before schema changes. Retain compatible workspace policies during any rollback. Do not roll back to a build that exposes public lessons.
- Establish a support contact, retention and deletion procedures, data processing terms, service monitoring and an incident response owner. Review the public privacy notice and commercial hosting terms with each institution.
- The app screens new passwords during invite and recovery with a padded Pwned Passwords range lookup. Only a five-character digest prefix is sent. Native Auth password protection is a separate setting. Review the security advisors after each release.

## On-device grammar coach

In Overview, type a test sentence and select **Review with AI**. The first request downloads about 120 MB of versioned public assets per browser. Do this on a few lab machines at a time before class. Use a modern browser with WebAssembly SIMD and module workers. Network usage and device performance vary. A learner needs an open lesson and an unfinished draft. Tests never expose coaching. A review only suggests a change. No draft is submitted or saved by the model.

This is a specialised text-to-text model for English grammar, not a general chat service. The 500-character limit applies to review only. The teacher controls lessons and the database scores tests. Quick feedback remains available on devices that cannot run AI.

- [Original model](https://huggingface.co/pszemraj/grammar-synthesis-small) and [quantised ONNX weights](https://huggingface.co/Xenova/grammar-synthesis-small) at revision 573e5a3a5a75113ec8e1250ea29233923301deff. The author specifies Apache 2.0 for the model. Training data is not included.
- Transformers.js 3.8.1 and ONNX Runtime Web run in a dedicated worker. The build packages the licence notices with the assets. Increment the coach-v1 path in the build, worker, local server, policy and host configuration before changing the immutable files.
- Keep the site under HTTPS. Never add inference keys or send drafts, recordings or personal data to model hosts. Keep the hosting bandwidth limits under review. If the model cannot load, assignments and submission remain usable.

## Optional college-hosted deployment

A Dockerfile is provided for an existing college server. Run `docker build -t clearspeak:local .` from the project directory. Run the image using `docker run --rm --env-file /secure/path/clearspeak.env -p 127.0.0.1:3000:3000 clearspeak:local` with an environment file kept outside the source tree. Set APP_URL to the approved HTTPS origin, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY and CLEAR_SPEAK_SESSION_SECRET. Keep the app behind an HTTPS reverse proxy. Check invitation and recovery URLs before switching domains.

Serve assets under /coach-v1/ over HTTPS with long-lived public caching. Do not cache API responses. Warm the model on a small batch of lab PCs at a time. Budget approximately 8.4 GB for the first download on 70 computers. The browser retries interrupted model startup twice. Suggestions that change key vocabulary, numbers or negation may be withheld. Always read the result before revising.

No live users are provisioned by the tests or Docker build. The image does not contain a roster, account secrets or an independent database. An operator still needs to manage database backups, lab device access, email delivery and provider quotas.
