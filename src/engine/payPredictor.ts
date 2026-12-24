import type { SalaryPayment } from '../types';
// Estimates only. All employer-specific rates and amounts come from the user's profile.
export const emptyPay = {
  basic: 0, days: 0, grant: 0, excellence: 0, specialty: 0, production: 0, additional: 0,
  fixed: 0, field: 0, minutes: 0, risk: 0, travel: 0, nature: 0, pension: 0, fundRate: 0,
  social: 0, funds: 0, family: 0, union: 0, disability: 0, tax: 0, martyrs: 0, loyalty: 0
};
export const emptyPlan = {name: '', start: '', balance: 0, rate: 0, day: '25'};
export type PayrollPlan = typeof emptyPlan;
export type PayProfile = typeof emptyPay & {plans: PayrollPlan[]};
export const adjustments = {rest: 0, award: 0, extra: 0, deduction: 0};
const validMonth = (m: string) => /^\d{4}-(0[1-9]|1[012])$/.test(m);
const amount = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1e9;
export function validPlan(p: PayrollPlan) {
  return !!p && typeof p.name === 'string' && !!p.name.trim() && p.name.length <= 100 &&
    typeof p.start === 'string' && validMonth(p.start) && ['15','25'].includes(p.day) &&
    amount(p.balance) && amount(p.rate) && p.balance >= .01 && p.rate >= .01;
}
export function readProfile(input: string): PayProfile {
  const raw = JSON.parse(input);
  if (!raw || !Array.isArray(raw.plans) || raw.plans.length > 200 || !raw.plans.every(validPlan)
      || !Object.keys(emptyPay).every(k => amount(raw[k])) || raw.basic <= 0
      || !Number.isInteger(raw.days) || raw.days > 31) throw new Error('Invalid salary setup');
  const profile: PayProfile = {...emptyPay, plans: raw.plans.map(({name,start,balance,rate,day}: PayrollPlan) =>
    ({name,start,balance,rate,day}))};
  for (const k of Object.keys(emptyPay) as (keyof typeof emptyPay)[]) profile[k] = raw[k];
  return profile;
}
const round = (n: number) => Math.round((n + 1e-8) * 100) / 100;
const sum = (...values: number[]) => values.reduce((total, v) => round(total + round(v)), 0);
const index = (month: string) => Number(month.slice(0,4)) * 12 + Number(month.slice(5)) - 1;
export function payrollDue(p: PayrollPlan, month: string) {
  const elapsed = index(month) - index(p.start);
  const rate = Math.round(p.rate * 100);
  const before = Math.max(0, Math.round(p.balance * 100) - Math.max(0, elapsed) * rate);
  const paid = elapsed < 0 ? 0 : Math.min(rate, before);
  return {paid: paid / 100, left: (before - paid) / 100};
}
export function predictSalary(p: PayProfile, month: string, trips: number | null, extra: typeof adjustments, cycle?: number) {
  if (!validMonth(month)) return null;
  const [year,m] = month.split('-').map(Number);
  const limit = new Date(Date.UTC(year,m-1,0)).getUTCDate();
  const d = p.days, b = p.basic;
  if (!amount(b) || !b || !Number.isInteger(d) || d < 0 || d > limit ||
    (trips !== null && (!Number.isInteger(trips) || !amount(trips))) ||
    !Object.values(extra).every(amount)) return null;
  const due = (day: string) => sum(...p.plans.filter(x => x.day === day).map(x => payrollDue(x,month).paid));
  const excellence = round(b*p.excellence/100);
  const production = b*p.production/100;
  const phase = cycle ?? m;
  const quarterly = phase%3 === 1 ? excellence : phase%3 === 0 ? Math.floor(production*100+1e-8)/100 : 0;
  const firstGross = sum(b,p.grant,excellence,phase%3 === 1 ? quarterly : 0,extra.award);
  const firstCut = sum(p.pension,2*round(b*p.fundRate/100),due('15'));
  const fieldPay = sum(d*p.field,d*p.minutes,d*p.risk/limit,(trips ?? (d ? 2 : 0))*p.travel,d ? p.nature : 0,extra.rest);
  const lastGross = sum(b,b*p.specialty/100,production,b*p.additional/100,p.fixed,
    phase%3 === 0 ? quarterly : 0,fieldPay,extra.extra);
  const lastCut = sum(p.social,p.pension,p.funds,p.family,p.union,p.disability,p.tax,p.martyrs,p.loyalty,due('25'),extra.deduction);
  const first = sum(firstGross,-firstCut), last = sum(lastGross,-lastCut);
  return {first,last,total:sum(first,last),firstCut,lastCut,quarterly,fieldPay};
}

export function normalizePaySetup(input: unknown): string {
  if (input === undefined || input === '') return '';
  if (typeof input !== 'string') throw new Error('Invalid pay setup');
  return JSON.stringify(readProfile(input));
}

export function previewStructure(p: PayProfile, month: string, trips: number | null, anchor: string, rows: SalaryPayment[], all: boolean) {
  if (!validMonth(anchor) || !validMonth(month)) return null;
  const changes: {months:string; day:number; oldDay:number; before:number|null; after:number}[] = [];
  const next = rows.map(row=>({...row}));
  for(let group=0; group<3; group++) {
    if(!all && index(month)%3 !== group) continue;
    const offset = (group - index(anchor)%3 + 3)%3;
    const months = ['Jan · Apr · Jul · Oct','Feb · May · Aug · Nov','Mar · Jun · Sep · Dec'][group];
    const estimate = predictSalary({...p,plans:[]},month,trips,adjustments,group+1);
    if(!estimate || (estimate.first<=0 || estimate.last<=0)) return null;
    const phase = next.filter(row=>Number(row.monthOffset)===offset);
    for(const day of [15,25]) {
      const exact = phase.filter(row=>Number(row.day)===day);
      const matches = day===25 ? phase.filter(row=>[25,30].includes(Number(row.day))) : exact;
      if(matches.length>1) return null;
      const current = matches[0];
      const after = day===15 ? estimate.first : estimate.last;
      changes.push({months,day,oldDay:current?.day ?? day,before:current?.amount ?? null,after});
      if(current) { current.day=day; current.amount=after; }
      else next.push({monthOffset:offset,day,amount:after});
    }
  }
  return {changes,next};
}
