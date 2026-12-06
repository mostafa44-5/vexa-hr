import { supabase, getSessionUser, getEmployeeProfile, signOutAndRedirect } from './supabase-init.js';
import { DEFAULT_COMPANY_POLICY, loadCompanyPolicy, clearCompanyPolicyCache } from './company-policy-engine.js';
const $ = id => document.getElementById(id);
const DAYS = [{v:0,n:'الأحد'},{v:1,n:'الاثنين'},{v:2,n:'الثلاثاء'},{v:3,n:'الأربعاء'},{v:4,n:'الخميس'},{v:5,n:'الجمعة'},{v:6,n:'السبت'}];
let profile = null, policy = {...DEFAULT_COMPANY_POLICY}, holidays = [];
const esc = v => String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function renderDays(){ $('workingDays').innerHTML = DAYS.map(d=>`<label class="day"><input type="checkbox" value="${d.v}" ${policy.working_days.includes(d.v)?'checked':''}><span>${d.n}</span></label>`).join(''); }
function renderHolidays(){ $('holidaysBody').innerHTML = holidays.length ? holidays.map(h=>`<tr><td>${esc(h.holiday_date)}</td><td>${esc(h.name)}</td><td><span class="badge ${h.is_paid?'':'unpaid'}">${h.is_paid?'مدفوعة':'غير مدفوعة'}</span></td><td><button class="danger" data-delete-holiday="${esc(h.id)}">حذف</button></td></tr>`).join('') : `<tr><td colspan="4" class="muted">لا توجد عطلات مضافة.</td></tr>`; }
async function recordPolicyVersion(nextPolicy, nextHolidays) {
  const companyId = profile.company_id || 'default-company';
  const version = Number(nextPolicy.version || policy.version || 0) + 1;
  const snapshot = { ...nextPolicy, version, holidays: nextHolidays };
  const { error } = await supabase.from('company_policy_settings').upsert({
    company_id: companyId, policy: { ...nextPolicy, version }, version,
    updated_by: profile.id, updated_at: new Date().toISOString()
  }, { onConflict: 'company_id' });
  if (error) throw error;
  const history = await supabase.from('company_policy_history').insert({
    company_id: companyId, version, policy_snapshot: snapshot, changed_by: profile.id
  });
  if (history.error) throw history.error;
  policy = { ...nextPolicy, version };
  clearCompanyPolicyCache();
  $('policyStatus').textContent = `تم حفظ الإصدار ${version}`;
}
async function load(){ $('policyStatus').textContent='جاري تحميل السياسة...'; const result=await loadCompanyPolicy({force:true}); policy=result.policy; holidays=result.holidays; renderDays(); renderHolidays(); $('standardHours').value=policy.standard_work_hours; $('countWeeklyOff').checked=!!policy.leave_counts_weekly_off_days; $('countPublicHolidays').checked=!!policy.leave_counts_public_holidays; $('policyStatus').textContent=`إصدار السياسة الحالي: ${policy.version}`; }
(async()=>{try{const user=await getSessionUser();if(!user){location.replace('login.html');return;}profile=await getEmployeeProfile(user.id);if(!profile){await signOutAndRedirect();return;}if(!['admin','hr'].includes(profile.role)){await Swal.fire({icon:'error',title:'غير مصرح',text:'تعديل سياسات الشركة متاح لمسؤول النظام والموارد البشرية فقط.'});location.replace('index.html');return;}await load();}catch(e){console.error(e);$('policyStatus').textContent='تعذر تحميل السياسة. تأكد من تنفيذ Migration 009.';}})();
$('reloadBtn').addEventListener('click',()=>load().catch(e=>Swal.fire('خطأ',e.message,'error')));
$('savePolicyBtn').addEventListener('click',async()=>{try{const days=[...$('workingDays').querySelectorAll('input:checked')].map(x=>Number(x.value));if(!days.length)throw new Error('يجب اختيار يوم عمل واحد على الأقل.');const hours=Number($('standardHours').value);if(!Number.isFinite(hours)||hours<1||hours>24)throw new Error('ساعات العمل يجب أن تكون بين 1 و24.');const next={working_days:days,standard_work_hours:hours,leave_counts_weekly_off_days:$('countWeeklyOff').checked,leave_counts_public_holidays:$('countPublicHolidays').checked};await recordPolicyVersion(next, holidays);await Swal.fire({icon:'success',title:'تم حفظ السياسة',text:'سيتم استخدام السياسة الجديدة في المعالجات القادمة.'});}catch(e){console.error(e);Swal.fire({icon:'error',title:'تعذر الحفظ',text:e.message||'حدث خطأ أثناء حفظ السياسة.'});}});
$('addHolidayBtn').addEventListener('click',async()=>{try{const date=$('holidayDate').value,name=$('holidayName').value.trim(),paid=$('holidayPaid').value==='true';if(!date||!name)throw new Error('أدخل التاريخ واسم العطلة.');const companyId=profile.company_id||'default-company';const {data,error}=await supabase.from('company_policy_holidays').insert({company_id:companyId,holiday_date:date,name,is_paid:paid,created_by:profile.id}).select('id,holiday_date,name,is_paid').single();if(error)throw error;holidays=[...holidays,data].sort((a,b)=>a.holiday_date.localeCompare(b.holiday_date));renderHolidays();await recordPolicyVersion(policy, holidays);$('holidayDate').value='';$('holidayName').value='';}catch(e){console.error(e);Swal.fire({icon:'error',title:'تعذر إضافة العطلة',text:e.message||'حدث خطأ.'});}});
$('holidaysBody').addEventListener('click',async e=>{const btn=e.target.closest('[data-delete-holiday]');if(!btn)return;const result=await Swal.fire({icon:'warning',title:'حذف العطلة؟',showCancelButton:true,confirmButtonText:'حذف',cancelButtonText:'إلغاء'});if(!result.isConfirmed)return;try{const id=btn.dataset.deleteHoliday;const {error}=await supabase.from('company_policy_holidays').delete().eq('id',id);if(error)throw error;holidays=holidays.filter(h=>h.id!==id);renderHolidays();await recordPolicyVersion(policy, holidays);}catch(e){Swal.fire({icon:'error',title:'تعذر الحذف',text:e.message});}});
