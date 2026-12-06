# Vexa HR — Repair Notes

Date: 2026-12-06
Base package: `Vexa_HR_Phase_1_Stage2_B2_B3.zip`

## Changes made

1. **Payroll absence calculation (`payroll.js`)**
   - Replaced `daysInMonth - presentDays` with a date-level working-day calculation.
   - Friday and Saturday are treated as the weekly weekend (Egypt deployment assumption).
   - Dates in `holidays` are excluded.
   - Approved annual/casual/sick leave dates are excluded from absence deductions.
   - Approved unpaid leave (`إجازة بدون مرتب` / `إجازة بدون راتب`) remains deductible.
   - Attendance is deduplicated by employee/date so multiple punches do not inflate present days.
   - Employees, attendance, leave and holiday inputs are fetched in pages rather than relying on one PostgREST response.

2. **Employee list pagination (`employees.js`)**
   - Employee directory results are fetched in 1,000-row pages until exhausted.

3. **Attendance report (`attendance-report.js`)**
   - Employees, attendance, approved leave and holidays are fetched in pages.
   - Absence counts exclude Friday/Saturday, holidays and approved leave.
   - Duplicate attendance punches on the same employee/date count as one attendance day.
   - Query date bounds now use the actual last day of the selected month.

4. **Dashboard (`dashboard.js`)**
   - Employee directory, attendance, and tracked-document reads use pagination.
   - Attendance chart counts unique employees per day rather than raw punch rows.

5. **Semantic RAG (`vexa-ai.js`)**
   - The query path requests a query embedding from `vexa-kb-embed` and passes it as `p_query_embedding` to `kb_hybrid_search`.
   - If embedding generation fails, keyword retrieval remains available as a fallback.

6. **Service worker (`sw.js`)**
   - Bumped cache version to `vexa-hr-shell-v4`.
   - Same-origin static assets now use network-first with `cache: no-cache`, falling back to the last cached asset only while offline.
   - Existing Supabase API/Auth/Storage/Functions network-only exclusions remain.

## Validation performed

- `node --check` passed for every JavaScript file in the package.
- Static inspection confirmed the repaired payroll formula no longer uses calendar days minus attendance days.
- Static inspection confirmed the affected employee/report/dashboard data reads now use pagination helpers.
- Static inspection confirmed `p_query_embedding` is now passed to `kb_hybrid_search`.

## Important limitations — not verified here

- No Supabase credentials or staging project were supplied; SQL migrations, RLS, Storage policies, RPC execution, and Edge Functions were not run against a live database.
- No real Gemini/OpenAI provider call was made.
- No browser end-to-end test or real payroll fixture was available.
- The payroll logic assumes Friday/Saturday are the company's weekend and treats annual/casual/sick approved leave as paid leave. Confirm company-specific weekend rules and sick-leave pay policy before using payroll for actual salary disbursement.
- The existing salary daily-rate divisor (`basicSalary / 30`) was retained; this repair changes absence-day eligibility, not the company's salary policy.
- Other issues from prior audits may remain outside the targeted findings repaired in this pass. This package is not certified production-ready.

## Company Policies Feature — 2026-12-06

Added a tenant-scoped Company Policies module in `company-policies.html` / `company-policies.js`, backed by `company-policy-engine.js` and database migration `009_company_policies.sql`.

The company can now configure weekly working days (including Friday/Saturday independently), standard daily hours, whether weekly rest days/public holidays count toward leave duration, and company-specific paid/unpaid holidays. Changes are versioned in `company_policy_history`.

Integrated the shared policy engine into payroll, attendance reporting, absentee classification, leave-request duration, employee self-service attendance calendar, and `ai_count_working_days`. Saved payroll rows can retain a policy + holiday snapshot to prevent later changes from silently altering the basis of a previously saved month.

Validation performed: JavaScript syntax check across all project JS files; isolated policy-engine tests for a custom 6-day schedule, leave-day counting, and paid-vs-unpaid holiday behavior. Not performed: live PostgreSQL migration execution, Supabase RLS tests, browser E2E, or live payroll regression against customer data.
