import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

// ============================================================================
// إعدادات مشروع Supabase
// احصل على القيمتين من: Supabase Dashboard → Project Settings → API
// ============================================================================
const SUPABASE_URL = "https://tsyuggmibrljyptiblss.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_2zYGFnSBazvGL2j9Htjtww_A9iH3nzB";

// الجلسة: true = تسجيل الدخول ينتهي بقفل التبويب (sessionStorage)
//         false = الجلسة تبقى محفوظة (localStorage)
const USE_SESSION_PERSISTENCE = false;

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    storage: USE_SESSION_PERSISTENCE ? window.sessionStorage : window.localStorage,
    autoRefreshToken: true,
    detectSessionInUrl: true
  }
});

// ============================================================================
// إنشاء حساب موظف جديد بدون تسجيل خروج الأدمن
// يستخدم عميل Supabase ثانوي في الذاكرة فقط (persistSession: false).
// ملاحظة: فعّل "Confirm email = OFF" من Authentication → Providers → Email
// في لوحة Supabase حتى يتمكن الموظف الجديد من الدخول فوراً بدون تأكيد بريد.
// ============================================================================
export async function createAuthUser(email, password) {
  const secondaryClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: `vexa-secondary-${Date.now()}`
    }
  });

  const { data, error } = await secondaryClient.auth.signUp({ email, password });
  if (error) throw error;

  // في Supabase لو البريد مسجل مسبقاً مع إخفاء وجوده، يرجع identities فارغة
  if (!data?.user?.id || (Array.isArray(data.user.identities) && data.user.identities.length === 0)) {
    const dupErr = new Error("User already registered");
    dupErr.code = "user_already_exists";
    throw dupErr;
  }

  return data.user.id;
}

// ============================================================================
// دوال مساعدة مشتركة للمصادقة والتخزين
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

export async function uploadFileAndGetUrl(bucket, path, file) {
  const { error: uploadError } = await supabase.storage
    .from(bucket)
    .upload(path, file, { upsert: false, contentType: file.type || undefined });
  if (uploadError) throw uploadError;

  const { data } = supabase.storage.from(bucket).getPublicUrl(path);
  return data.publicUrl;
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
