import { standardPaydays } from '../../engine/payrollSchedule';
import { useState } from 'react';
import { useBudgetStore } from '../../store/useBudgetStore';
import { Modal } from '../Common/Modal';
import { Action } from './CalendarPrimitives';
import { DateUtils } from '../../engine/dateUtils';
import { adjustments, emptyPay, emptyPlan, previewStructure, payrollDue, predictSalary, readProfile, validPlan,
  type PayProfile, type PayrollPlan } from '../../engine/payPredictor';
import './SalaryPredictor.css';

const amount = (n:number) => n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const labels = {
  basic:'Basic salary', days:'Prior month field days', grant:'Occasions grant', excellence:'Excellence %',
  specialty:'Specialty %', production:'Production %', additional:'Extra production %', fixed:'Other fixed pay',
  field:'Per field day', minutes:'40 minutes / day', risk:'Monthly risk pool', travel:'Travel + bus / trip',
  nature:'Work nature', pension:'Pension per payday', fundRate:'Each of two mid-month funds %',
  social:'Social insurance', funds:'Month-end funds combined', family:'Family medical', union:'Union',
  disability:'Disability fund', tax:'Tax', martyrs:'Martyrs’ fund', loyalty:'Loyalty contribution',
  restUnits:'Rest units', midBasic:'15th basic (0 = same)', firstDeduction:'Extra cut on 15th', rest:'Other rest pay', award:'Extra on 15th', extra:'Extra on 25th', deduction:'Extra cut on 25th'
};
const configKeys = Object.keys(emptyPay) as (keyof typeof emptyPay)[];
function numberField(label:string, value:number, change:(v:number)=>void, whole=false) {
  return <label key={label}>{label}<input type="number" inputMode={whole?'numeric':'decimal'} min="0"
    step={whole?1:'any'} value={Number.isFinite(value)?value:''}
    onChange={e=>change(e.target.valueAsNumber)}/></label>;
}

export function SalaryPredictor({onClose}:{onClose:()=>void}) {
  const [month,setMonth] = useState(()=>DateUtils.currentYearMonth());
  const pattern = useBudgetStore(s=>s.salaryPattern);
  const anchor = useBudgetStore(s=>s.salaryAnchorMonth) || DateUtils.currentYearMonth();
  const [review,showReview] = useState(false);
  const [all,setAll] = useState(true);
  const saved = useBudgetStore(s=>s.payPredictor);
  const [original,baseline] = useState(saved);
  const [profile,change] = useState<PayProfile>(()=>{
    try { if(saved) return readProfile(saved); } catch { /* editable blank setup */ }
    return {...emptyPay,plans:[]};
  });
  const [extras,adjust] = useState(adjustments);
  const [trips,setTrips] = useState('');
  const [draft,setDraft] = useState<PayrollPlan|null>(null);
  const [index,setIndex] = useState(-1);
  const [setup,setSetup] = useState('');
  const [message,note] = useState('');
  const busy = saved !== original;
  function load() {
    try {
      change(readProfile(setup));setSetup('');setDraft(null);adjust(adjustments);setTrips('');
      note('Setup loaded. Save below to include it in your budget.');
    } catch { note('Invalid setup. Paste the complete JSON including both braces.'); }
  }
  function remember(remove=false) {
    try {
      const value = remove ? '' : JSON.stringify(readProfile(JSON.stringify(profile)));
      const state = useBudgetStore.getState();
      if (state.payPredictor !== original) return;
      state.savePayPredictor(value);
      baseline(value);
      if(remove) {change({...emptyPay,plans:[]});setDraft(null);adjust(adjustments);setTrips('');setSetup('');}
      note(remove?'Setup cleared.':'Saved to budget. Use Drive sync to transfer your setup.');
    } catch { note('Unable to save. Check inputs and budget storage.'); }
  }
  const result = configKeys.every(k=>Number.isFinite(profile[k]) && profile[k]>=0)
    ? predictSalary(profile,month,trips===''?null:Number(trips),extras) : null;
  const proposal = result && !draft ? previewStructure(profile,month,trips===''?null:Number(trips),anchor,standardPaydays(pattern),all) : null;
  function applyStructure() {
    const state=useBudgetStore.getState();
    if(!proposal || pattern!==state.salaryPattern || (state.salaryAnchorMonth || DateUtils.currentYearMonth())!==anchor) return;
    if(state.payPredictor!==original) return;
    const setupValue=JSON.stringify(readProfile(JSON.stringify(profile)));
    state.updateSalaryPattern(proposal.next,setupValue);
    baseline(setupValue);
    onClose();
  }
  const field = (k:keyof typeof emptyPay) => numberField(labels[k],profile[k],v=>change({...profile,[k]:v}),k==='days');
  function apply() {
    if(!draft || !validPlan(draft)) return;
    const plans=profile.plans.slice();
    plans[index<0?plans.length:index]=draft;
    change({...profile,plans});setDraft(null);note('Installments updated. Remember to save changes in your budget.');
  }
  function toggleLinked(enabled:boolean) {
    const next = {...profile};
    if (enabled) {
      next.referenceBasic = profile.basic;
      next.exemptPay = 0;
      next.scalePension = true;
    } else {
      delete next.referenceBasic;
      delete next.exemptPay;
      delete next.scalePension;
    }
    change(next);
  }
  return <Modal isOpen onClose={onClose} title="Predict salary" subtitle="EGP · Review recurring payments before applying." maxWidth="570px">
    <div className="pay-est" data-refresh-draft="">
      <fieldset disabled={busy} onChange={()=>note('')}>
        <details open={!profile.basic || !!setup}>
          <summary>Load setup</summary>
          <label>Private setup JSON<textarea rows={3} value={setup} autoComplete="off" spellCheck={false}
            onChange={e=>setSetup(e.target.value)} /></label>
          {!busy && message && <p>{message}</p>}
          <Action onClick={load} disabled={!setup.trim()}>Load</Action>
          <p>Or enter rates and deductions below. Unset amounts default to zero.</p>
        </details>
        <label>Pay month<input type="month" value={month} onChange={e=>setMonth(e.target.value)}/></label>
        <div className="pay-fields">{field('basic')}{field('days')}</div>
        <label>Calculation mode<select value={profile.referenceBasic===undefined?'fixed':'linked'}
          onChange={e=>toggleLinked(e.target.value==='linked')}>
          <option value="fixed">Fixed amounts</option>
          <option value="linked" disabled={!(profile.basic>=.01)}>Link to basic salary</option>
        </select></label>
        {profile.referenceBasic!==undefined && <details>
          <summary>Linked rates and exclusions</summary>
          <p>Set the reference to the basic salary used for your original 40-minute pay, month-end funds and pension. Keep it unchanged when testing a raise.</p>
          <div className="pay-fields">
            {numberField('Reference basic',profile.referenceBasic,v=>change({...profile,referenceBasic:v}))}
            {numberField('Other exempt earnings',profile.exemptPay ?? 0,v=>change({...profile,exemptPay:v}))}
          </div>
          <label>Pension estimate<select value={profile.scalePension?'scale':'manual'} onChange={e=>change({...profile,scalePension:e.target.value==='scale'})}>
            <option value="scale">Scale with basic (approximate)</option><option value="manual">Use pension entered below</option>
          </select></label>
          <p>Each month-end fund uses the mid-month rate on 2.65 times the change in basic, added to its original amount. The martyrs’ fund uses 0.05% of earnings excluding travel, quarterly production, extra payments and other exempt earnings.</p>
        </details>}
        <div className="pay-result" aria-live="polite">
          <span>Estimated take-home · EGP</span>
          {result ? <><strong>{amount(result.total)}</strong>
            <div>15th · net <b>{amount(result.first)}</b></div><div>25th · net <b>{amount(result.last)}</b></div>
          </> : <p>Enter a positive basic salary and valid days in the previous month. Check for blank or negative amounts.</p>}
        </div>
        <Action disabled={!result || !!draft} onClick={()=>showReview(!review)}>{review?'Cancel review':'Apply to salary structure'}</Action>
        {review && <div className="pay-plan">
          <label>Repeat across<select value={all?'year':'group'} onChange={e=>setAll(e.target.value==='year')}>
            <option value="year">January to December · all groups</option><option value="group">Selected month’s group only</option></select></label>
          <p>Paydays are the 15th and 25th across all groups. Estimates repeat with the selected attendance, trips and risk rate. Temporary installments and one-offs are excluded. This also saves your calculator settings.</p>
          {proposal ? proposal.changes.map((r,i)=><div key={i}>
            {i%2===0 && <b>{r.months}</b>}
            <p>Day {r.oldDay!==r.day? r.oldDay+" → ":""}{r.day} · {r.before===null?'New':amount(r.before)} → {amount(r.after)}</p>
          </div>) : <p>Check pay amounts, duplicate dates and unfinished installments before applying.</p>}
          <Action primary disabled={!proposal || (JSON.stringify(proposal.next)===JSON.stringify(pattern) && JSON.stringify(profile)===original)} onClick={applyStructure}>Update salary schedule</Action>
        </div>}
        {result && <details><summary>Calculation details</summary>
          <p>Field pay · {amount(result.fieldPay)}<br/>Quarterly bonus · {amount(result.quarterly)}<br/>
          40-minute pay · {amount(result.minutesPay)}<br/>Pension per payday · {amount(result.pension)}<br/>
          Month-end funds · {amount(result.funds)}<br/>Martyrs’ fund · {amount(result.martyrs)}<br/>
          Deductions on 15th · {amount(result.firstCut)}<br/>Deductions on 25th · {amount(result.lastCut)}</p>
        </details>}
        <details><summary>Trips and one-off changes</summary>
          <p>Each rest unit pays twice the basic divided by the number of days in the prior month. Use other rest pay for separate adjustments.</p>
          <label>Trips<input type="number" min="0" step="1" inputMode="numeric" placeholder="Auto · 2 with attendance, else 0"
            value={trips} onChange={e=>setTrips(e.target.value)}/></label>
          <div className="pay-fields">{(Object.keys(adjustments) as (keyof typeof adjustments)[]).map(k=>
            numberField(labels[k],extras[k],v=>adjust({...extras,[k]:v})))}</div>
        </details>
        <details><summary>Payroll installments ({profile.plans.length})</summary>
          <p>Only payroll deductions. Avoid adding the same payment as a budget expense.</p>
          {profile.plans.map((plan,i)=>{
            const due=month?payrollDue(plan,month):null;
            return <div className="pay-plan" key={i}><b>{plan.name} · {plan.day}th</b>
              {due && <p>{amount(due.paid)} deducted · {amount(due.left)} left</p>}
              <Action disabled={!!draft} onClick={()=>{setIndex(i);setDraft(plan);}}>Edit</Action>
              <Action disabled={!!draft} onClick={()=>{change({...profile,plans:profile.plans.filter((_,n)=>n!==i)});note('Removed from estimate. Save to keep this change.');}}>Remove</Action>
            </div>;
          })}
          {draft ? <div className="pay-plan">
            <label>Name<input maxLength={100} placeholder="Summer trips, meals, loan…" value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
            <label>First deduction<input type="month" value={draft.start} onChange={e=>setDraft({...draft,start:e.target.value})}/></label>
            <label>Payday<select value={draft.day} onChange={e=>setDraft({...draft,day:e.target.value})}><option value="15">15th</option><option value="25">25th</option></select></label>
            {numberField('Opening balance',draft.balance,v=>setDraft({...draft,balance:v}))}
            {numberField('Monthly payment',draft.rate,v=>setDraft({...draft,rate:v}))}
            <Action onClick={apply} disabled={!validPlan(draft)}>Apply installment</Action>
            <Action onClick={()=>setDraft(null)}>Cancel</Action>
          </div> : <Action onClick={()=>{setIndex(-1);setDraft({...emptyPlan,start:month});}}>Add installment</Action>}
        </details>
        <details><summary>Pay rates and allowances</summary>
          <p>Extra excellence in Jan, Apr, Jul and Oct. Extra production in Mar, Jun, Sep and Dec. Rates use basic salary.</p>
          <div className="pay-fields">{configKeys.slice(2,configKeys.indexOf('pension')).map(field)}</div>
        </details>
        <details><summary>Estimated deductions</summary><div className="pay-fields">{configKeys.slice(configKeys.indexOf('pension')).filter(k=>!profile.referenceBasic || k!=='martyrs').map(field)}</div></details>
        <p>Save rates, basic, days and installments with your budget, including Drive sync and backups. Trips and one-off adjustments stay temporary.</p>
        <Action primary disabled={!result || !!draft} onClick={()=>void remember()}>Save calculator settings</Action>
        <details><summary>Clear saved setup</summary><Action onClick={()=>void remember(true)}>Remove setup from budget</Action></details>
      </fieldset>
      <p role="status">{busy?'Setup changed elsewhere. Close and reopen to load the latest copy.':message}</p>
    </div>
  </Modal>;
}
