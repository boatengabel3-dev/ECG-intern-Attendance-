# ECG Intern Attendance
Logo: public/ecg-logo.jpg (use as-is, never recolour).
1. `supabase db push` runs migrations 001 (schema, RLS) and 002 (Ghana holidays 2026-2027).
2. `supabase functions deploy submit-attendance send-holiday-notifications`
3. Secrets: `supabase secrets set CRON_SECRET=...`. Schedule send-holiday-notifications daily at 06:00 GMT.
4. Holidays marked is_confirmed=false (Eid, Nkrumah Day, in-lieu days) must be confirmed against the government's annual announcement.

## Frontend
`cp .env.example .env` (fill URL + anon key), `npm install`, `npm run dev`. Deploy with HTTPS enabled (required for GPS).
Create the first system admin by inserting a profiles row with role='system_admin', account_status='active' for an existing auth user (Supabase SQL editor).
