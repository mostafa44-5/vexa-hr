# Vexa HR — Company Policies Implementation

## Added
- `company-policies.html` / `company-policies.js`: Admin/HR policy management UI.
- `company-policy-engine.js`: shared working-day and leave-day calculation helpers.
- `supabase/migrations/009_company_policies.sql`: tenant-scoped policy, holiday and history tables; payroll policy snapshot columns; RLS.
- Payroll, attendance report detail and summary, absentee classification, leave-request duration, employee self-service attendance calendar, and the AI working-day RPC now read the company working-day policy instead of assuming Friday/Saturday are off.

## Policy fields
- `working_days`: JavaScript weekday numbers (0 Sunday ... 6 Saturday).
- `standard_work_hours`: standard hours per day.
- `leave_counts_weekly_off_days`: whether weekly off-days are counted in leave duration.
- `leave_counts_public_holidays`: whether public holidays are counted in leave duration.
- Company-specific holidays with paid/unpaid marker; paid holidays are excluded from scheduled workdays, while unpaid holidays remain deduction-eligible days.

## Deployment
1. Back up the Supabase project.
2. Run `supabase/migrations/009_company_policies.sql` after migrations 001–008 in the same project.
3. Deploy the complete frontend folder.
4. Sign in as Admin/HR and open `company-policies.html`.
5. Set the actual company workdays and holidays before running a new payroll.

## Important limitations / follow-up
- Existing legacy `holidays` table is still read as paid holidays for backward compatibility. It is project-scoped in the current deployment model; migrate its rows to `company_policy_holidays` if you later consolidate tenants into one shared database.
- This first delivery centralizes weekly schedule + company holiday rules and applies them to payroll, attendance reporting, and employee attendance calendar. Leave-request duration creation/validation, manager dashboards, absentee list and all other analytics still need a follow-up integration pass before claiming every module follows the policy.
- Payroll snapshots are stored when a payroll is saved through the existing `merge_payroll_records` flow. Existing payroll rows with no snapshot continue to use the configured current policy until their next save; do not regenerate historical approved payrolls.
- A policy history row is created on each policy save. Holiday add/delete operations also create a new policy-history version.
- No live Supabase SQL/RLS or browser E2E tests were possible in this offline workspace.
