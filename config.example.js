// ============================================================================
// Vexa HR – Safe Per-Company Configuration Template (Phase 1 Security Hardened)
// ============================================================================
// Instructions:
//   1. Copy this file to `config.js` (NEVER commit `config.js` with real keys
//      if your repository is public, and NEVER place service_role, DB password,
//      GEMINI_API_KEY, or OPENAI_API_KEY in frontend files).
//   2. Only the public Supabase Project URL and Publishable / Anon Key belong
//      in frontend configuration.
//   3. Optionally load `<script src="config.js"></script>` before module scripts
//      to override defaults in `supabase-init.js` without editing core code.
// ============================================================================

window.__VEXA_CONFIG__ = {
  supabaseUrl: "https://YOUR_PROJECT_ID.supabase.co",
  supabaseAnonKey: "YOUR_SUPABASE_PUBLISHABLE_OR_ANON_KEY",
  useSessionPersistence: false
};
