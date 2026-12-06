# Vexa HR — UI/UX Refresh

## Scope
Presentation-layer refresh only. No database schema, SQL migration, Supabase configuration, Edge Function, API contract, authentication rule, payroll rule, attendance rule, leave rule, or business workflow was intentionally changed.

## Included
- Unified Vexa blue / white / turquoise visual identity and shared design tokens.
- Consistent surfaces, cards, buttons, form focus states, tables, dialogs, and responsive spacing.
- Improved sidebar active-page indication and a quick page-search field on standard sidebar layouts.
- Desktop sidebar expanded by default for new browser preferences; existing saved preferences are preserved.
- Keyboard Escape handling for closing mobile sidebar overlays.
- Added Company Policies to the mobile More navigation.
- Applied the visual layer to all application HTML pages except the offline fallback page.

## Files changed
- HTML pages: shared stylesheet/script inclusion only.
- `ui-enhancements.js`: desktop sidebar default preference changed to expanded for first-time users.
- `mobile-experience.js`: Company Policies navigation entry added.
- Added `vexa-brand-refresh.css` and `vexa-navigation.js`.

## Validation
- `node --check` passed for all root JavaScript files.
- All SQL files remained byte-for-byte unchanged.
- Supabase Edge Functions and backend/business-logic modules remained unchanged.

## Important
This package has not been visually browser-tested against a live Supabase environment. Please test the main dashboard, employee list, attendance, leaves, payroll, Vexa AI, Company Policies, login, and mobile navigation before deploying to a customer.
