import type { CashEntry } from '../types';
import { isCreditCardExpense, isCreditSettlementRow, linkedCardKey } from './creditCards';
import { getEntryActualAmount, getEntryActualDate, isLoanInflow } from './forecast';
import { buildHomeAllocations } from './homeAllocations';

const round=(value:number)=>Math.round(value*100)/100;
export const activityNet=(t:{income:number;expense:number;repayment:number;fee:number})=>round(t.income-t.expense-t.repayment-t.fee);
export function buildActivityReport(rows:CashEntry[],actuals:Record<string,number>,dates:Record<string,string>){
 type Totals={month:string;income:number;expense:number;repayment:number;card:number;fee:number};
 const empty=(month:string):Totals=>({month,income:0,expense:0,repayment:0,card:0,fee:0});
 const data=new Map<string,Totals>();
 const bucket=(month:string)=>{let value=data.get(month);if(!value){value=empty(month);data.set(month,value);}return value;};
 const allocations=buildHomeAllocations(rows,actuals,dates);
 for(const e of rows){
  if(e.conversionType==='fx-sale'||isLoanInflow(e))continue;
  const bin=e.type==='income'?'income':isCreditCardExpense(e)?'card':isCreditSettlementRow(e)?'repayment':'expense';
  const date=getEntryActualDate(e,dates);
  const parts=e.draws?.length?e.draws:[{date,amount:getEntryActualAmount(e,actuals),instapayFeeAmount:0,creditCard:undefined}];
  for(const d of parts){
   const month=(d.date||date).slice(0,7);
   if(!/^\d{4}-\d{2}$/.test(month)||!(d.amount>0||Number(d.instapayFeeAmount)>0))continue;
   const t=bucket(month);const partBin=bin==='expense'&&linkedCardKey(d)?'card':bin;t[partBin]=round(t[partBin]+Number(d.amount||0));t.fee=round(t.fee+Number(d.instapayFeeAmount||0));
  }
  for(const a of allocations.get(e.id)??[]){const t=bucket(a.month);t.expense=round(t.expense-a.total);}
 }
 const months=[...data.values()].sort((a,b)=>b.month.localeCompare(a.month));
 const lifetime=empty('all');
 for(const t of months)for(const k of ['income','expense','repayment','card','fee'] as const)lifetime[k]=round(lifetime[k]+t[k]);
 return {months,lifetime};
}
