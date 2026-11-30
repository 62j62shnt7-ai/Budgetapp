import { useEffect, useState, type ReactNode } from 'react';

/** The budget is persisted as shared records, not field-level writes. Never let
 * two tabs calculate updates from different local copies of the same records. */
export function BudgetEditingLease({children}:{children:ReactNode}){
 const [state,setState]=useState<'checking'|'waiting'|'editor'|'unavailable'>(()=>typeof navigator!=='undefined'&&typeof navigator.locks?.request==='function'?'checking':'unavailable');
 useEffect(()=>{
  const locks=navigator.locks;
  // Older WebViews have no cross-tab coordinator; retain the single-tab legacy workflow.
  if(!locks?.request)return;
  let controller:AbortController|undefined;
  let release:(()=>void)|undefined;
  let timer:number|undefined;
  const stop=()=>{
   if(timer!==undefined){window.clearTimeout(timer);timer=undefined;}
   controller?.abort();
   release?.();
   release=undefined;
  };
  const acquire=()=>{
   const attempt=new AbortController();
   controller=attempt;
   timer=window.setTimeout(()=>{if(!attempt.signal.aborted)setState('waiting');},200);
   void locks.request('budget-control-editing-session',{mode:'exclusive',signal:attempt.signal},async()=>{
    if(attempt.signal.aborted)return;
    if(timer!==undefined){window.clearTimeout(timer);timer=undefined;}
    setState('editor');
    await new Promise<void>(resolve=>{release=resolve;});
   }).catch(()=>{
    if(!attempt.signal.aborted){
     if(timer!==undefined){window.clearTimeout(timer);timer=undefined;}
     setState('unavailable');
    }
   });
  };
  const onHide=(event:PageTransitionEvent)=>{
   if(event.persisted){stop();setState('checking');}
  };
  const onShow=(event:PageTransitionEvent)=>{if(event.persisted){setState('checking');acquire();}};
  acquire();
  window.addEventListener('pagehide',onHide);
  window.addEventListener('pageshow',onShow);
  return ()=>{stop();window.removeEventListener('pagehide',onHide);window.removeEventListener('pageshow',onShow);};
 },[]);
 if(state==='checking')return <main className="budget-lease-panel"><p role="status">Opening your budget…</p></main>;
 if(state==='waiting')return <main className="budget-lease-panel">
  <h1>Budget is open in another tab</h1><p role="status">Close the other Budget Control tab to continue here. This prevents one edit from overwriting another.</p>
 </main>;
 return <>{state==='unavailable'&&<p className="budget-lease-warning" role="status">Use one Budget Control tab at a time in this browser.</p>}{children}</>;
}
