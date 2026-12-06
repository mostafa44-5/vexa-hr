import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

// ============================================================================
// إعدادات مشروع Supabase (Public Project URL + Publishable/Anon Key ONLY)
// NEVER place service_role, DB passwords, or AI provider API keys in frontend!
// Optional runtime override via window.__VEXA_CONFIG__ (see config.example.js)
// ============================================================================
const RUNTIME_CFG = (typeof window !== "undefined" && window.__VEXA_CONFIG__) || {};
const SUPABASE_URL = RUNTIME_CFG.supabaseUrl || "https://tsyuggmibrljyptiblss.supabase.co";
const SUPABASE_ANON_KEY = RUNTIME_CFG.supabaseAnonKey || "sb_publishable_2zYGFnSBazvGL2j9Htjtww_A9iH3nzB";

// الجلسة: true = تسجيل الدخول ينتهي بقفل التبويب (sessionStorage)
//         false = الجلسة تبقى محفوظة (localStorage)
const USE_SESSION_PERSISTENCE = typeof RUNTIME_CFG.useSessionPersistence === "boolean"
  ? RUNTIME_CFG.useSessionPersistence
  : false;

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    storage: USE_SESSION_PERSISTENCE ? window.sessionStorage : window.localStorage,
    autoRefreshToken: true,
    detectSessionInUrl: true
  }
});

// ============================================================================
// SEC-07: Safe HTML Escaping & Strict URL Protocol Validation
// ============================================================================
export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[ch]));
}

export function validateSafeUrl(rawUrl, { allowRelative = false } = {}) {
  const s = String(rawUrl ?? "").trim();
  if (!s) return "";
  // Reject ASCII control chars / null bytes / whitespace obfuscation
  if (/[\u0000-\u001F\u007F]/.test(s)) return "";

  if (allowRelative && /^[a-zA-Z0-9._/-]+(\?[a-zA-Z0-9._=&%-]*)?(#[a-zA-Z0-9._-]*)?$/.test(s) && !s.startsWith("//")) {
    return s;
  }

  try {
    const parsed = new URL(s);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.href;
    }
  } catch {
    // Not a valid absolute URL
  }
  return "";
}

// ============================================================================
// SEC-02: Active Employee Verification Helper
// ============================================================================
const INACTIVE_STATUSES = new Set([
  "inactive", "terminated", "suspended", "resigned", "disabled",
  "غير نشط", "مفصول", "مستقيل", "موقوف", "منتهي الخدمة"
]);

export function isActiveEmployeeProfile(profile) {
  if (!profile || !profile.id) return false;
  const st = String(profile.status ?? "نشط").trim().toLowerCase();
  return !INACTIVE_STATUSES.has(st);
}

// ============================================================================
// SEC-02: إنشاء حساب موظف جديد عبر Edge Function محمية (vexa-admin-create-user)
// لا يعتمد على Public Signup في الواجهة الأمامية ولا يكشف service_role أبداً.
// ============================================================================
export async function createAuthUser(email, password, role = "employee") {
  const { data, error } = await supabase.functions.invoke("vexa-admin-create-user", {
    body: { email, password, role }
  });

  if (error) {
    let errMsg = error.message || "Failed to create employee auth account";
    let errCode = "";
    try {
      if (error.context && typeof error.context.json === "function") {
        const body = await error.context.json();
        if (body?.error) errMsg = body.error;
        if (body?.code) errCode = body.code;
      }
    } catch {
      // Non-JSON response fallback
    }
    const err = new Error(errMsg);
    if (errCode) err.code = errCode;
    else if (String(errMsg).toLowerCase().includes("already")) err.code = "user_already_exists";
    throw err;
  }

  if (!data?.ok || !data?.user_id) {
    const err = new Error(data?.error || "Failed to create employee auth account");
    if (data?.code) err.code = data.code;
    throw err;
  }

  return data.user_id;
}

// ============================================================================
// دوال مساعدة مشتركة للمصادقة
// ============================================================================
export async function requireAuth(redirectTo = "login.html") {
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error || !session?.user) {
    window.location.replace(redirectTo);
    return null;
  }
  return { session, user: session.user };
}

export async function getSessionUser() {
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error) throw error;
  return session?.user || null;
}

export async function getEmployeeProfile(uid) {
  const { data, error } = await supabase
    .from("employees")
    .select("*")
    .eq("id", uid)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function signOutAndRedirect(target = "login.html") {
  await supabase.auth.signOut();
  window.location.replace(target);
}

// ============================================================================
// SEC-03: Private Storage Buckets, MIME/Size Validation & Signed URL Helpers
// ============================================================================
const PRIVATE_BUCKETS = new Set(["cvs", "documents", "employee_attachments", "vexa_kb_private"]);
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
const BUCKET_ALLOWED_MIME = {
  cvs: new Set([
    "application/pdf",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ]),
  documents: new Set([
    "application/pdf",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "image/png",
    "image/jpeg",
    "image/webp"
  ]),
  employee_attachments: new Set([
    "application/pdf",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "image/png",
    "image/jpeg",
    "image/webp"
  ])
};

function normalizeSafeStoragePath(rawPath) {
  let decoded = String(rawPath ?? "").trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    return "";
  }
  if (!decoded || /[\u0000-\u001F\u007F\\]/.test(decoded) || decoded.startsWith("/")) {
    return "";
  }
  const segments = decoded.split("/");
  if (segments.some((seg) => !seg || seg === "." || seg === ".." || seg.includes(".."))) {
    return "";
  }
  return decoded;
}

export function parseStorageReference(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;

  // Canonical private storage reference: storage://<bucket>/<path>
  const canonical = raw.match(/^storage:\/\/([a-zA-Z0-9_-]+)\/(.+)$/);
  if (canonical && PRIVATE_BUCKETS.has(canonical[1])) {
    const safePath = normalizeSafeStoragePath(canonical[2]);
    return safePath ? { bucket: canonical[1], path: safePath } : null;
  }

  // Legacy Supabase public/signed storage URLs (backwards compatibility for pre-Phase-1 rows)
  const safeLegacyUrl = validateSafeUrl(raw);
  if (safeLegacyUrl) {
    try {
      const parsedUrl = new URL(safeLegacyUrl);
      const legacy = parsedUrl.pathname.match(/^\/storage\/v1\/object\/(?:public|sign|authenticated)\/([a-zA-Z0-9_-]+)\/(.+)$/);
      if (legacy && PRIVATE_BUCKETS.has(legacy[1])) {
        const safePath = normalizeSafeStoragePath(legacy[2]);
        return safePath ? { bucket: legacy[1], path: safePath } : null;
      }
    } catch {
      return null;
    }
  }

  return null;
}

export async function getSignedStorageUrl(bucketOrRef, path = null, expiresIn = 300) {
  let bucket = bucketOrRef;
  let objectPath = path;

  if (!objectPath) {
    const parsed = parseStorageReference(bucketOrRef);
    if (!parsed) return validateSafeUrl(bucketOrRef);
    bucket = parsed.bucket;
    objectPath = parsed.path;
  }

  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(objectPath, expiresIn);

  if (error || !data?.signedUrl) {
    throw error || new Error("Unable to generate signed URL");
  }
  return validateSafeUrl(data.signedUrl);
}

export async function openPrivateStorageFile(refOrUrl) {
  const parsed = parseStorageReference(refOrUrl);
  if (parsed) {
    const signed = await getSignedStorageUrl(parsed.bucket, parsed.path, 300);
    if (!signed) throw new Error("Invalid signed URL");
    window.open(signed, "_blank", "noopener,noreferrer");
    return;
  }

  const safeExternal = validateSafeUrl(refOrUrl);
  if (!safeExternal) {
    throw new Error("Blocked unsafe URL");
  }
  window.open(safeExternal, "_blank", "noopener,noreferrer");
}

export async function uploadFileAndGetUrl(bucket, path, file) {
  if (!file) throw new Error("No file selected");
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error("حجم الملف يتجاوز الحد المسموح به (5 ميجابايت).");
  }

  const allowedMimes = BUCKET_ALLOWED_MIME[bucket];
  if (allowedMimes && file.type && !allowedMimes.has(file.type)) {
    throw new Error("نوع الملف غير مسموح به أمنياً.");
  }

  const cleanPath = String(path || "").replace(/\.\.+/g, "_");
  const { error: uploadError } = await supabase.storage
    .from(bucket)
    .upload(cleanPath, file, { upsert: false, contentType: file.type || undefined });
  if (uploadError) throw uploadError;

  // Private buckets return canonical storage:// reference resolved on-demand via signed URLs
  if (PRIVATE_BUCKETS.has(bucket)) {
    return `storage://${bucket}/${cleanPath}`;
  }

  const { data } = supabase.storage.from(bucket).getPublicUrl(cleanPath);
  return data.publicUrl;
}

// Delegated safe click handler for private storage file buttons/links across all pages
if (typeof document !== "undefined" && !window.__vexaStorageClickBound) {
  window.__vexaStorageClickBound = true;
  document.addEventListener("click", async (ev) => {
    const trigger = ev.target?.closest?.("[data-vexa-storage-ref]");
    if (!trigger) return;
    ev.preventDefault();
    const ref = trigger.getAttribute("data-vexa-storage-ref");
    if (!ref) return;
    try {
      await openPrivateStorageFile(ref);
    } catch (err) {
      console.error("Private file access error:", err);
      if (typeof window.Swal !== "undefined") {
        window.Swal.fire("تعذر فتح الملف", "لا تملك صلاحية الوصول إلى هذا الملف أو انتهت صلاحية الجلسة.", "error");
      }
    }
  });
}

export function isPermissionError(err) {
  if (!err) return false;
  const code = String(err.code || "");
  const msg = String(err.message || "").toLowerCase();
  return code === "42501" || code === "PGRST301" || msg.includes("permission") || msg.includes("row-level security");
}

export function isDuplicateError(err) {
  if (!err) return false;
  return String(err.code || "") === "23505";
}
