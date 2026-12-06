import { supabase } from './supabase-init.js';

export const DEFAULT_COMPANY_POLICY = Object.freeze({
  working_days: [0, 1, 2, 3, 4], // Sunday-Thursday; editable by the company
  standard_work_hours: 8,
  leave_counts_weekly_off_days: false,
  leave_counts_public_holidays: false,
  version: 1
});

let cachedPolicy = null;
let cachedHolidays = null;
let cachedAllHolidays = null;
let cachedAt = 0;
const CACHE_TTL_MS = 60_000;

export async function loadCompanyPolicy({ force = false } = {}) {
  if (!force && cachedPolicy && Date.now() - cachedAt < CACHE_TTL_MS) {
    return { policy: cachedPolicy, holidays: cachedHolidays || [], allHolidays: cachedAllHolidays || cachedHolidays || [] };
  }
  const [settingsRes, holidaysRes, legacyHolidaysRes] = await Promise.all([
    supabase.from('company_policy_settings').select('policy, version, updated_at').maybeSingle(),
    supabase.from('company_policy_holidays').select('id, holiday_date, name, is_paid').order('holiday_date'),
    supabase.from('holidays').select('date, name').order('date')
  ]);
  if (settingsRes.error) throw settingsRes.error;
  if (holidaysRes.error) throw holidaysRes.error;
  if (legacyHolidaysRes.error) throw legacyHolidaysRes.error;
  const raw = settingsRes.data?.policy || {};
  const days = Array.isArray(raw.working_days)
    ? [...new Set(raw.working_days.map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 6))].sort()
    : [...DEFAULT_COMPANY_POLICY.working_days];
  cachedPolicy = {
    ...DEFAULT_COMPANY_POLICY,
    ...raw,
    working_days: days,
    version: Number(settingsRes.data?.version || raw.version || 1)
  };
  cachedHolidays = holidaysRes.data || [];
  const merged = new Map();
  (legacyHolidaysRes.data || []).forEach(h => merged.set(h.date, { holiday_date: h.date, name: h.name, is_paid: true, legacy: true }));
  cachedHolidays.forEach(h => merged.set(h.holiday_date, h));
  cachedAllHolidays = [...merged.values()].sort((a, b) => a.holiday_date.localeCompare(b.holiday_date));
  cachedAt = Date.now();
  return { policy: cachedPolicy, holidays: cachedHolidays, allHolidays: cachedAllHolidays };
}

export function clearCompanyPolicyCache() {
  cachedPolicy = null;
  cachedHolidays = null;
  cachedAllHolidays = null;
  cachedAt = 0;
}

export function isCompanyWorkingDay(dateValue, policy = DEFAULT_COMPANY_POLICY) {
  const date = typeof dateValue === 'string' ? new Date(`${dateValue}T00:00:00`) : dateValue;
  return !!date && Array.isArray(policy?.working_days) && policy.working_days.includes(date.getDay());
}

export function getCompanyWorkingDates(startDate, endDate, policy = DEFAULT_COMPANY_POLICY, holidayRows = []) {
  const holidayMap = new Map((holidayRows || []).map(h => [String(h.holiday_date || h.date).slice(0, 10), h]));
  const out = [];
  const cursor = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  for (; cursor <= end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    const key = cursor.toISOString().slice(0, 10);
    const weekday = cursor.getUTCDay();
    const holiday = holidayMap.get(key);
    if (!(policy?.working_days || DEFAULT_COMPANY_POLICY.working_days).includes(weekday)) continue;
    if (holiday?.is_paid !== false && holiday) continue;
    out.push(key);
  }
  return out;
}

export function getCompanyLeaveDates(startDate, endDate, policy = DEFAULT_COMPANY_POLICY, holidayRows = []) {
  const holidayMap = new Map((holidayRows || []).map(h => [String(h.holiday_date || h.date).slice(0, 10), h]));
  const out = [];
  const cursor = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  for (; cursor <= end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    const key = cursor.toISOString().slice(0, 10);
    const weekday = cursor.getUTCDay();
    const working = (policy?.working_days || DEFAULT_COMPANY_POLICY.working_days).includes(weekday);
    const holiday = holidayMap.get(key);
    const countOff = !!policy?.leave_counts_weekly_off_days;
    const countHoliday = !!policy?.leave_counts_public_holidays;
    if ((!working && !countOff) || (holiday && !countHoliday)) continue;
    out.push(key);
  }
  return out;
}
