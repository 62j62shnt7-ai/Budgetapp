import React, { useState, useMemo, useLayoutEffect, useId, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import type { CashEntry } from '../../types';
import { DateUtils, formatMoney as preciseMoney, formatWholeMoney } from '../../engine/dateUtils';
import { positionFloatingTooltip } from '../../utils/tooltipPosition';

interface ForecastChartProps {
  entries: CashEntry[];
  totalCash: number;
  rangeMonths: number;
  mode: 'entries' | 'monthly';
  simAmount?: number;
  simDate?: string;
  onSelectDate?: (date: string) => void;
  variant?: 'daily';
}

interface SeriesPoint {
  index: number;
  date: string;
  shortLabel: string;
  fullLabel: string;
  category?: string;
  type?: 'income' | 'expense';
  amount?: number;
  delta?: number;
  openingBalance: number;
  closingBalance: number;
  balance: number;
  simulatedBalance: number;
  isPostSim: boolean;
  safeToSpend: number;
  safeToSpendDate?: string;
  shortfallDate?: string;
  shortfallBalance?: number;
  net: number;
  isOpening?: boolean;
  isScenario?: boolean;
  income?: number;
  expense?: number;
  incomeCount?: number;
  expenseCount?: number;
}

function DailyPointDetails({point,mode,startingCash,today,simAmount}:{point:SeriesPoint;mode:ForecastChartProps['mode'];startingCash:number;today:string;simAmount:number}){
  const monthly=mode==='monthly'&&!point.isOpening;
  const net=Math.round((point.balance-startingCash)*100)/100;
  const change=(n:number)=> (n>0?'+':'')+preciseMoney(n);
  const percent=startingCash===0?'':` (${net>0?'+':''}${(net/Math.abs(startingCash)*100).toFixed(1)}%)`;
  const tone=(n:number)=>n<0?'daily-forecast-negative':n>0?'cal-in':'';
  return <>
    <header className="daily-point-heading">
      <div><b>{point.category??point.fullLabel}</b>
        <small>{monthly?'Monthly forecast':point.fullLabel+(point.date<today?' · Carried forward':'')}</small>
      </div>
      <div><small>{monthly?'Closing balance':'Projected balance'}</small>
        <strong className={point.balance<0?'daily-forecast-negative':''}>{preciseMoney(point.balance)}</strong>
      </div>
    </header>
    <dl className="daily-point-metrics">
      {!point.isOpening&&!point.isScenario&&<div><dt>Opening balance</dt><dd>{preciseMoney(point.openingBalance)}</dd></div>}
      {point.type&&<div><dt>{point.type==='income'?'Income':'Expense'}</dt><dd className={tone(point.delta??0)}>{change(point.delta??0)}</dd></div>}
      {monthly&&<>
        <div><dt>Income ({point.incomeCount??0})</dt><dd className={tone(point.income??0)}>{change(point.income??0)}</dd></div>
        <div><dt>Expenses ({point.expenseCount??0})</dt><dd className={tone(-(point.expense??0))}>{change(-(point.expense??0))}</dd></div>
        <div><dt>Net this month</dt><dd className={tone(point.net)}>{change(point.net)}</dd></div>
      </>}
      <div><dt>{point.isOpening?'Room to spend today':monthly?'Room to spend at month end':'Room to spend from here'}</dt>
        <dd className={tone(point.safeToSpend)}>{preciseMoney(point.safeToSpend)}</dd></div>
      {point.safeToSpend<0&&point.shortfallDate&&<div><dt>First shortfall from here</dt><dd className="daily-forecast-negative">{DateUtils.formatDisplayDate(point.shortfallDate)} · {preciseMoney(point.shortfallBalance??point.safeToSpend)}</dd></div>}
      {point.safeToSpend<0&&point.safeToSpendDate&&<div><dt>Lowest balance on</dt><dd className="daily-forecast-negative">{DateUtils.formatDisplayDate(point.safeToSpendDate)}</dd></div>}
      {!point.isOpening&&<div><dt>Net from start</dt><dd className={tone(net)}>{change(net)}{percent}</dd></div>}
      {point.isPostSim&&<>
        {point.isScenario&&<div><dt>Test purchase amount</dt><dd className="daily-forecast-negative">{change(-simAmount)}</dd></div>}
        <div><dt>With test purchase</dt><dd className={point.simulatedBalance<0?'daily-forecast-negative':''}>{preciseMoney(point.simulatedBalance)}</dd></div>
      </>}
    </dl>
  </>;
}

// Compact axis-label formatter (12,500 -> "12.5K"). Tooltips keep full formatMoney.
const formatAxisLabel = (val: number): string => {
  const abs = Math.abs(val);
  if (abs >= 1_000_000) {
    const v = val / 1_000_000;
    return `${v % 1 === 0 ? v.toFixed(0) : v.toFixed(1)}M`;
  }
  if (abs >= 1000) {
    const v = val / 1000;
    return `${v % 1 === 0 ? v.toFixed(0) : v.toFixed(1)}K`;
  }
  return `${Math.round(val)}`;
};

export const ForecastChart: React.FC<ForecastChartProps> = ({
  entries,
  totalCash,
  rangeMonths,
  mode,
  simAmount = 0,
  simDate = '',
  onSelectDate,
  variant,
}) => {
  const daily=variant==='daily';
  const formatMoney=daily?preciseMoney:formatWholeMoney;
  const [pinnedIndex,setPinnedIndex]=useState(0);
  const scrubPointer=useRef<number|null>(null);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [wrapEl, setWrapEl] = useState<HTMLDivElement | null>(null);
  const setWrapNode = useCallback((node: HTMLDivElement | null) => {
    wrapRef.current = node;
    setWrapEl(node);
  }, []);
  const reactId = useId().replace(/[^a-zA-Z0-9]/g, '');
  const clipId = `fcClip-${reactId}`;
  const areaId=`fcArea-${reactId}`,lineId=`fcLine-${reactId}`;
  const glowId = `fcGlow-${reactId}`;

  const [dims, setDims] = useState<{ w: number; h: number }>({ w: 1000, h: 340 });

  useLayoutEffect(() => {
    const el = wrapEl;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setDims((prev) => (Math.abs(prev.w - rect.width) < 0.5 && Math.abs(prev.h - rect.height) < 0.5
          ? prev
          : { w: rect.width, h: rect.height }));
      }
    };
    measure();
    if(typeof ResizeObserver==='undefined')return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [wrapEl]);

  const today = DateUtils.todayString();
  const currentYm = DateUtils.currentYearMonth();
  const targetEndMonth = DateUtils.addMonths(currentYm, Math.max(0, rangeMonths - 1));
  const [endYear, endMonth] = DateUtils.parseYearMonth(targetEndMonth);
  const cutoffDate = DateUtils.formatDate(endYear, endMonth, DateUtils.getLastDayOfMonth(endYear, endMonth));
  const isSimActive = simAmount > 0 && !!simDate;

  // Build time series based on mode
  const series: SeriesPoint[] = useMemo(() => {
    const list: SeriesPoint[] = [];

    if (mode === 'entries') {
      // Starting balance node at Today
      list.push({
        index: 0,
        date: today,
        shortLabel: 'Today',
        fullLabel: `${DateUtils.formatDisplayDate(today)} (Starting Balance)`,
        category: 'Starting Balance',
        openingBalance: totalCash,
        closingBalance: totalCash,
        balance: totalCash,
        simulatedBalance: totalCash,
        isPostSim: false,
        safeToSpend: totalCash,
        net: 0,
        isOpening: true,
      });

      // Filter entries within date range [up to cutoffDate].
      // Overdue obligations (< today) are mapped so they take effect from today's starting balance.
      const filtered = entries
        .filter((e) => e.date && e.date <= cutoffDate)
        .sort((a, b) => {
          const dateA = !daily&&a.date < today ? today : a.date;
          const dateB = !daily&&b.date < today ? today : b.date;
          if (dateA !== dateB) return dateA < dateB ? -1 : 1;
          if (a.type !== b.type) return a.type === 'income' ? -1 : 1;
          return 0;
        });

      let running = totalCash;
      let scenarioInserted=false;
      const addScenarioPoint=()=>{
        list.push({
          index:list.length,date:simDate,shortLabel:new Intl.DateTimeFormat('en',{month:'short',day:'numeric',timeZone:'UTC'}).format(new Date(simDate)),
          fullLabel:DateUtils.formatDisplayDate(simDate),category:'Test purchase',balance:running,net:0,
          openingBalance:running,closingBalance:running,simulatedBalance:running-simAmount,isPostSim:true,isScenario:true,safeToSpend:0,
        });
        scenarioInserted=true;
      };
      filtered.forEach((entry, idx) => {
        if(daily&&isSimActive&&!scenarioInserted&&entry.date>simDate)addScenarioPoint();
        const amt = Number(entry.amount || 0);
        const delta = entry.type === 'income' ? amt : -amt;
        const prevBal = running;
        running = Math.round((running + delta) * 100) / 100;

        const [ey, em, ed] = DateUtils.parseDate(entry.date);
        const dObj = new Date(Date.UTC(ey, em - 1, ed));
        const shortLabel = dObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
        const fullLabel = DateUtils.formatDisplayDate(entry.date);

        list.push({
          index: daily?list.length:idx+1,
          date: entry.date,
          shortLabel,
          fullLabel,
          category: entry.category || (entry.type === 'income' ? 'Income' : 'Expense'),
          type: entry.type,
          amount: amt,
          delta,
          openingBalance: prevBal,
          closingBalance: running,
          balance: running,
          simulatedBalance: running,
          isPostSim: false,
          safeToSpend: 0,
          net: delta,
        });
      });
      if(daily&&isSimActive&&!scenarioInserted)addScenarioPoint();
    } else {
      // Monthly mode
      const monthlyIncomes: Record<string, number> = {};
      const monthlyExpenses: Record<string, number> = {};
      const monthlyIncomeCount: Record<string, number> = {};
      const monthlyExpenseCount: Record<string, number> = {};

      entries.forEach((entry) => {
        const month = DateUtils.getMonthKey(daily&&entry.date<today?today:entry.date);
        if (!month) return;
        const amount = Number(entry.amount || 0);
        if (entry.type === 'income') {
          monthlyIncomes[month] = (monthlyIncomes[month] || 0) + amount;
          monthlyIncomeCount[month] = (monthlyIncomeCount[month] || 0) + 1;
        } else {
          monthlyExpenses[month] = (monthlyExpenses[month] || 0) + amount;
          monthlyExpenseCount[month] = (monthlyExpenseCount[month] || 0) + 1;
        }
      });

      const [startYear, startMonth] = currentYm.split('-').map(Number);
      let running = totalCash;
      if(daily)list.push({index:0,date:today,shortLabel:'Today',fullLabel:DateUtils.formatDisplayDate(today),category:'Starting Balance',
        openingBalance:running,closingBalance:running,balance:running,simulatedBalance:running,isPostSim:false,safeToSpend:running,net:0,isOpening:true});

      for (let i = 0; i < rangeMonths; i++) {
        const y = startYear + Math.floor((startMonth - 1 + i) / 12);
        const m = ((startMonth - 1 + i) % 12) + 1;
        const monthKey = `${y}-${String(m).padStart(2, '0')}`;

        const income = monthlyIncomes[monthKey] || 0;
        const expense = monthlyExpenses[monthKey] || 0;
        const net = Math.round((income - expense) * 100) / 100;
        const opening = running;
        running = Math.round((running + net) * 100) / 100;

        const dateObj = new Date(Date.UTC(y, m - 1, 1));
        const shortLabel = dateObj.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
        const fullLabel = dateObj.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });

        list.push({
          index: daily?i+1:i,
          date: daily?DateUtils.formatDate(y,m,DateUtils.getLastDayOfMonth(y,m)):`${monthKey}-01`,
          shortLabel,
          fullLabel,
          openingBalance: opening,
          closingBalance: running,
          balance: running,
          simulatedBalance: running,
          isPostSim: false,
          safeToSpend: 0,
          net,
          income,
          expense,
          incomeCount: monthlyIncomeCount[monthKey] || 0,
          expenseCount: monthlyExpenseCount[monthKey] || 0,
        });
      }
    }

    // Backward pass for safeToSpend
    let minFromRight = Infinity;
    let minimumDate: string | undefined;
    let firstNegativeDate: string | undefined;
    let firstNegativeBalance: number | undefined;
    for (let i = list.length - 1; i >= 0; i--) {
      const b = list[i].balance;
      if (b <= minFromRight) { minFromRight = b; minimumDate = list[i].date; }
      list[i].safeToSpend = minFromRight;
      list[i].safeToSpendDate = minimumDate;
      if (b < 0) { firstNegativeDate = list[i].date; firstNegativeBalance = b; }
      list[i].shortfallDate = firstNegativeDate;
      list[i].shortfallBalance = firstNegativeBalance;
    }

    if(daily&&mode==='monthly'){
      // Month-end snapshots can hide an intramonth shortfall. Use every later cash movement
      // for the room-to-spend readout, while keeping the plotted balances monthly.
      const chron=[...entries].filter(e=>e.date&&e.date<=cutoffDate)
        .sort((a,b)=>a.date.localeCompare(b.date)||(a.type===b.type?0:a.type==='income'?-1:1));
      const dailyBalances=chron.reduce<{date:string;balance:number}[]>((result,entry)=>{
        const balance=Math.round(((result.at(-1)?.balance??totalCash)+Number(entry.amount||0)*(entry.type==='income'?1:-1))*100)/100;
        result.push({date:entry.date,balance});return result;
      },[]);
      let index=dailyBalances.length-1;
      let floor=Infinity;
      let floorDate: string | undefined;
      let firstDate: string | undefined;
      let firstBalance: number | undefined;
      for(let month=list.length-1;month>=0;month--){
        const point=list[month];
        while(index>=0&&(point.isOpening||dailyBalances[index].date>point.date)){
          const candidate=dailyBalances[index--];
          if(candidate.balance<=floor){floor=candidate.balance;floorDate=candidate.date;}
          if(candidate.balance<0){firstDate=candidate.date;firstBalance=candidate.balance;}
        }
        point.safeToSpend=Math.min(point.balance,floor);
        point.safeToSpendDate=point.balance<=floor?point.date:floorDate;
        point.shortfallDate=point.balance<0?point.date:firstDate;
        point.shortfallBalance=point.balance<0?point.balance:firstBalance;
      }
    }

    // Apply simulation if active
    if (isSimActive) {
      const scenarioIndex=list.findIndex(point=>point.isScenario);
      list.forEach((s,index) => {
        let isPost = false;
        if (s.date) {
          isPost = daily?(!s.isOpening&&(mode==='entries'?index>=scenarioIndex:s.date>=simDate)):s.date>=simDate;
        }
        s.isPostSim = isPost;
        s.simulatedBalance = isPost ? s.balance - simAmount : s.balance;
      });
    }

    return list;
  }, [entries, totalCash, rangeMonths, mode, today, cutoffDate, currentYm, isSimActive, simAmount, simDate, daily]);

  // Key to replay the draw-in animation whenever the underlying trajectory meaningfully changes.
  const animKey = `${mode}-${rangeMonths}-${series.length}-${isSimActive ? 'sim' : 'nosim'}`;

  if (series.length === 0) {
    return (
      <div style={{ padding: '40px', textAlign: 'center', color: 'var(--muted)' }}>
        No forecast data available
      </div>
    );
  }

  // Layout & Coordinate system — matches the wrap's real measured pixel size, so text
  // and stroke widths render at their true intended size on any screen instead of being
  // squished by a fixed abstract viewBox on narrow (mobile) widths.
  const viewBoxW = dims.w;
  const viewBoxH = dims.h;
  const isNarrow = viewBoxW < 480;
  const padL = isNarrow ? 52 : 72;
  const padR = isNarrow ? 24 : 36;
  const padT = 30;
  const padB = 40;

  const chartW = viewBoxW - padL - padR;
  const chartH = viewBoxH - padT - padB;

  const baseValues = series.map((s) => s.balance);
  const simValues = isSimActive ? series.map((s) => s.simulatedBalance) : [];
  // A monthly line can stay positive even if cash falls below zero within a month.
  const firstShortfallDate=daily?series[0].shortfallDate:undefined;
  const firstShortfallBalance=daily?series[0].shortfallBalance:undefined;
  const allValues = [...baseValues, ...simValues, ...(firstShortfallBalance===undefined?[]:[firstShortfallBalance])];
  const hasDeficit = allValues.some((value) => value < 0);

  let rawMin = Math.min(...allValues);
  let rawMax = Math.max(...allValues);

  if (rawMin === rawMax) {
    if (rawMin >= 0) {
      rawMax = rawMin === 0 ? 1000 : rawMin * 1.35;
      rawMin = 0;
    } else {
      rawMin = rawMin * 1.35;
      rawMax = 0;
    }
  }

  // Auto-scale breathing room: pad the range proportionally to itself so peaks/troughs
  // never hug the chart edges, no matter how big or small the trajectory is.
  const prePadRange = rawMax - rawMin || 1;
  rawMax += prePadRange * 0.12;
  if (hasDeficit) rawMin -= prePadRange * 0.08;

  const rawRange = rawMax - rawMin || 1;
  const roughStep = rawRange / 5;
  const stepMagnitude = 10 ** Math.floor(Math.log10(roughStep));
  const normalizedStep = roughStep / stepMagnitude;
  const niceStep =
    (normalizedStep <= 1 ? 1 : normalizedStep <= 2 ? 2 : normalizedStep <= 5 ? 5 : 10) *
    stepMagnitude;
  const minVal = hasDeficit
    ? Math.floor(rawMin / niceStep) * niceStep
    : 0;
  const maxVal = Math.ceil(rawMax / niceStep) * niceStep;
  const range = maxVal - minVal || 1;

  const getY = (val: number) => padT + chartH - ((val - minVal) / range) * chartH;
  const getX = (idx: number) => padL + (idx / Math.max(1, series.length - 1)) * chartW;

  const zeroY = getY(0);
  const points = series.map((s, idx) => ({ x: getX(idx), y: getY(s.balance) }));
  const firstShortfallIndex=firstShortfallDate&&firstShortfallBalance!==undefined?(
    mode==='entries'?series.findIndex(p=>!p.isScenario&&p.balance<0):(()=>{
      const right=series.findIndex(p=>p.date>=firstShortfallDate);
      if(right<=0)return 0;
      const left=right-1;
      const days=DateUtils.daysBetween(series[left].date,series[right].date);
      const fraction=days>0?Math.max(0,Math.min(1,DateUtils.daysBetween(series[left].date,firstShortfallDate)/days)):1;
      return left+fraction;
    })()
  ): -1;
  const firstShortfallPoint=firstShortfallIndex>=0&&firstShortfallBalance!==undefined?
    {x:getX(firstShortfallIndex),y:getY(firstShortfallBalance)}:null;
  const simPoints = isSimActive ? series.map((s, idx) => ({ x: getX(idx), y: getY(s.simulatedBalance) })) : [];
  const simulatedPostIndices = isSimActive
    ? series.map((point, index) => point.isPostSim ? index : -1).filter((index) => index >= 0)
    : [];
  const simulatedLowestIndex = simulatedPostIndices.length > 0
    ? simulatedPostIndices.reduce((lowestIndex, index) =>
        series[index].simulatedBalance < series[lowestIndex].simulatedBalance ? index : lowestIndex)
    : null;
  const simulatedLowestPoint = simulatedLowestIndex === null
    ? null
    : { series: series[simulatedLowestIndex], coordinate: simPoints[simulatedLowestIndex] };

  // Bezier curve generator
  const buildSmoothPath = (pts: { x: number; y: number }[]) => {
    if (pts.length < 2) return `M ${pts[0]?.x || 0},${pts[0]?.y || 0}`;
    let d = `M ${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[Math.min(pts.length - 1, i + 2)];

      const cp1x = p1.x + (p2.x - p0.x) / 6;
      const cp1y = p1.y + (p2.y - p0.y) / 6;
      const cp2x = p2.x - (p3.x - p1.x) / 6;
      const cp2y = p2.y - (p3.y - p1.y) / 6;

      d += ` C ${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
    }
    return d;
  };

  // A smoothed curve can imply an unrecorded shortfall between two real points.
  const buildPath=daily?(pts:{x:number;y:number}[])=>pts.map((p,i)=>`${i?'L':'M'} ${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '):buildSmoothPath;
  const pathD = buildPath(points);
  const simPathD = isSimActive ? buildPath(simPoints) : '';

  // Area under curve
  const areaD = `${pathD} L ${points[points.length - 1].x.toFixed(1)},${(padT + chartH).toFixed(1)} L ${points[0].x.toFixed(1)},${(padT + chartH).toFixed(1)} Z`;

  // Grid ticks
  const gridTicks: { val: number; y: number }[] = [];
  const tickCount = Math.max(1, Math.ceil((maxVal - minVal) / niceStep));
  for (let index = 0; index <= tickCount; index += 1) {
    const value = Math.min(minVal + index * niceStep, maxVal);
    const roundedValue = Math.round(value / niceStep) * niceStep;
    gridTicks.push({ val: roundedValue, y: getY(roundedValue) });
  }

  const maxXLabels = Math.max(2, Math.min(10, Math.floor(chartW / 72)));
  const labelStep = Math.max(1, Math.ceil((series.length - 1) / (maxXLabels - 1)));

  // Active hover data
  const selectedIndex=hoverIndex ?? (daily?Math.min(pinnedIndex,series.length-1):null);
  const activePoint = selectedIndex !== null ? series[selectedIndex]??null : null;
  const activeCoord = selectedIndex !== null ? points[selectedIndex]??null : null;
  const choose=(index:number)=>{
    setPinnedIndex(index);
    setHoverIndex(null);
    if(onSelectDate)onSelectDate(series[index].date||today);
  };

  const cumChange = activePoint ? activePoint.balance - totalCash : 0;
  const cumPct = totalCash !== 0 && activePoint ? ((cumChange / Math.abs(totalCash)) * 100).toFixed(1) : '0';
  const sign = cumChange >= 0 ? '+' : '';

  // Converts a real screen clientX into the nearest series index — shared by mouse and
  // touch handlers so both scrub the same way.
  const clientXToIndex = (clientX: number): number => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return 0;
    const scaleX = viewBoxW / rect.width;
    const svgX = (clientX - rect.left) * scaleX;
    const relative = (svgX - padL) / Math.max(1, chartW);
    const idx = Math.round(relative * (series.length - 1));
    return Math.min(series.length - 1, Math.max(0, idx));
  };

  return (
   <div className={daily?'daily-forecast-widget':undefined}>
    <div ref={setWrapNode} className="forecast-line-svg-wrap" style={{ position: 'relative', width: '100%', userSelect: 'none' }}>
      <style>{`
        @keyframes fcPointIn {
          from { opacity: 0; transform: scale(0.25); }
          to { opacity: 1; transform: scale(1); }
        }
        @keyframes fcFadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        @keyframes fcPulseRing {
          0% { opacity: 0.55; r: 6; }
          100% { opacity: 0; r: 13; }
        }
        /* Tooltip placement is measured in the portal ref; keep this animation opacity-only. */
        @keyframes fcTooltipPop {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        .fc-point-enter {
          transform-box: fill-box;
          transform-origin: center;
          animation: fcPointIn 0.38s cubic-bezier(0.34, 1.56, 0.64, 1) both;
        }
        .fc-area-enter { animation: fcFadeIn 0.7s ease both; }
        .fc-today-pulse {
          animation: fcPulseRing 2.1s ease-out infinite;
        }
        .fc-tooltip-pop { animation: fcTooltipPop 0.16s ease-out both; }
      `}</style>
      <svg
        className="forecast-line-svg" role={daily?'img':undefined} aria-label={daily?'Projected cash balance':undefined}
        viewBox={`0 0 ${viewBoxW} ${viewBoxH}`}
        preserveAspectRatio="none"
        style={{ width: '100%', height: '100%', display: 'block', overflow: 'hidden' }}
      >
        <defs>
          <linearGradient id={areaId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={daily?'var(--cal-accent)':'#0f766e'} stopOpacity="0.32" />
            <stop offset="60%" stopColor={daily?'var(--cal-accent)':'#0f766e'} stopOpacity="0.08" />
            <stop offset="100%" stopColor={daily?'var(--cal-accent)':'#0f766e'} stopOpacity="0.0" />
          </linearGradient>
          <linearGradient id={lineId} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor={daily?'var(--cal-accent)':'#0f766e'} />
            <stop offset="50%" stopColor={daily?'var(--cal-accent)':'#14b8a6'} />
            <stop offset="100%" stopColor={daily?'var(--cal-accent)':'#2dd4bf'} />
          </linearGradient>
          <filter id={glowId} x="-35%" y="-35%" width="170%" height="170%">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <clipPath id={clipId}>
            <rect x={padL - 6} y={0} width={chartW + 12} height={viewBoxH}>
              {!daily&&<animate
                attributeName="width"
                from="0"
                to={chartW + 12}
                dur="0.85s"
                fill="freeze"
                calcMode="spline"
                keyTimes="0;1"
                keySplines="0.22 1 0.36 1"
              />}
            </rect>
          </clipPath>
        </defs>

        {/* Horizontal grid lines */}
        {gridTicks.map((t, idx) => (
          <g key={idx}>
            <line
              x1={padL}
              y1={t.y}
              x2={padL + chartW}
              y2={t.y}
              stroke="var(--line)"
              strokeDasharray="4 4"
              strokeWidth="1"
              opacity="0.6"
            />
            <text
              x={padL - 10}
              y={t.y + 4}
              textAnchor="end"
              fontSize="10"
              fill="var(--muted)"
              fontFamily="var(--font-main)"
            >
              {formatAxisLabel(t.val)}
            </text>
          </g>
        ))}

        {/* Zero line */}
        {hasDeficit && zeroY >= padT && zeroY <= padT + chartH && (
          <g>
            <line
              x1={padL}
              y1={zeroY}
              x2={padL + chartW}
              y2={zeroY}
              stroke="#ef4444"
              strokeDasharray="4 3"
              strokeWidth="1.5"
              opacity="0.95"
            />
            <text
              x={padL - 10}
              y={zeroY + 4}
              textAnchor="end"
              fontSize="10"
              fontWeight="700"
              fill="#ef4444"
              fontFamily="var(--font-main)"
            >
              0
            </text>
          </g>
        )}

        {/* Animated draw-in group: everything that should reveal left-to-right on data change */}
        <g key={animKey} clipPath={`url(#${clipId})`}>
          {/* Deficit hazard area if balance drops below zero */}
          {hasDeficit && zeroY < padT + chartH && (
            <rect
              className="fc-area-enter"
              x={padL}
              y={Math.max(padT, zeroY)}
              width={chartW}
              height={Math.max(0, padT + chartH - Math.max(padT, zeroY))}
              fill="rgba(239, 68, 68, 0.08)"
            />
          )}

          {/* Area fill */}
          <path className="fc-area-enter" d={areaD} fill={`url(#${areaId})`} />

          {/* Soft glow halo beneath the trajectory line */}
          <path
            d={pathD}
            fill="none"
            stroke={daily?'var(--cal-accent)':'#2dd4bf'}
            strokeWidth="7"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.35"
            filter={`url(#${glowId})`}
          />

          {/* Trajectory line */}
          <path
            d={pathD}
            fill="none"
            stroke={daily?'var(--cal-accent)':`url(#${lineId})`} data-daily-trajectory={daily?'true':undefined}
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Simulated trajectory curve */}
          {isSimActive && simPathD && (
            <path
              d={simPathD}
              fill="none"
              stroke="#f59e0b"
              strokeWidth="2.5"
              strokeDasharray="5 4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {simulatedLowestPoint && (
            <g pointerEvents="none">
              <line
                x1={simulatedLowestPoint.coordinate.x}
                y1={padT}
                x2={simulatedLowestPoint.coordinate.x}
                y2={padT + chartH}
                stroke="#f59e0b"
                strokeWidth="1.5"
                strokeDasharray="3 3"
                opacity="0.8"
              />
              <circle
                cx={simulatedLowestPoint.coordinate.x}
                cy={simulatedLowestPoint.coordinate.y}
                r="8"
                fill="#f59e0b"
                stroke="var(--surface)"
                strokeWidth="3"
              />
              <g transform={`translate(${Math.min(Math.max(simulatedLowestPoint.coordinate.x - 78, padL), padL + chartW - 156)}, 2)`}>
                <rect width="156" height="22" rx="6" fill="#92400e" opacity="0.88" />
                <text x="78" y="15" textAnchor="middle" fontSize="10" fill="#fff" fontFamily="var(--font-main)">
                  Low: {formatMoney(simulatedLowestPoint.series.simulatedBalance)} · {simulatedLowestPoint.series.shortLabel}
                </text>
              </g>
            </g>
          )}

          {/* Point nodes & X-axis labels */}
          {points.map((pt, idx) => {
            const s = series[idx];
            const isNegative = s.balance < 0;
            const isHovered = selectedIndex === idx;

            // Only show labels on periodic points to prevent clutter
            const showLabel = idx === 0 || idx === series.length - 1 ||
              (idx % labelStep === 0&&(!daily||points.at(-1)!.x-pt.x>=56));

            return (
              <g key={idx}>
                {s.isOpening && (
                  <circle
                    className="fc-today-pulse"
                    cx={pt.x}
                    cy={pt.y}
                    r="6"
                    fill="none"
                    stroke="#14b8a6"
                    strokeWidth="2"
                  />
                )}
                {(!daily||series.length<=38||isHovered||s.isOpening||idx===series.length-1)&&<circle
                  className="fc-point-enter"
                  cx={pt.x}
                  cy={pt.y}
                  r={isHovered ? 7 : series.length > 36 ? 3 : 4.5}
                  fill={isNegative ? '#ef4444' : daily?'var(--cal-accent)':s.isOpening ? '#0f766e' : '#14b8a6'}
                  stroke="var(--surface)"
                  strokeWidth={isHovered ? 3.5 : 2}
                  style={{ transition: 'r 0.15s ease', animationDelay: daily?'0s':`${Math.min(idx * 0.015, 0.5)}s` }}
                />}

                {showLabel && (
                  <text
                    className="forecast-x-axis-label"
                    x={idx === 0 ? Math.max(pt.x, padL) : idx === series.length - 1 ? Math.min(pt.x, viewBoxW - padR) : pt.x}
                    y={viewBoxH - 12}
                    textAnchor={idx === 0 ? 'start' : idx === series.length - 1 ? 'end' : 'middle'}
                    fontSize="10"
                    fill="var(--muted)"
                    fontFamily="var(--font-main)"
                  >
                    {s.shortLabel}
                  </text>
                )}
              </g>
            );
          })}
        </g>

        {/* Hover vertical crosshair line + glowing intersection dot */}
        {activeCoord && (
          <g pointerEvents="none">
            <line
              x1={activeCoord.x}
              y1={padT}
              x2={activeCoord.x}
              y2={padT + chartH}
              stroke={daily?'var(--cal-accent)':'var(--teal)'}
              strokeWidth="1.5"
              strokeDasharray="3 3"
              opacity="0.9"
            />
            <circle
              cx={activeCoord.x}
              cy={activeCoord.y}
              r="5"
              fill={daily?'var(--cal-accent)':'#2dd4bf'}
              filter={`url(#${glowId})`}
              opacity="0.95"
            />
          </g>
        )}

        {firstShortfallPoint&&<g pointerEvents="none" data-first-shortfall-date={firstShortfallDate} data-first-shortfall-balance={firstShortfallBalance}>
          <title>First shortfall · {DateUtils.formatDisplayDate(firstShortfallDate!)} · {preciseMoney(firstShortfallBalance!)}</title>
          <circle cx={firstShortfallPoint.x} cy={firstShortfallPoint.y} r="10" fill="none" stroke="#ef4444" strokeWidth="2.5"/>
          <circle cx={firstShortfallPoint.x} cy={firstShortfallPoint.y} r="6" fill="#ef4444" stroke="var(--surface)" strokeWidth="2"/>
        </g>}

        {/* Unified interactive overlay: computes the nearest series point from the actual
            pointer/touch position, so scrubbing works with touch (which doesn't retarget
            move events across sibling elements the way mouse hover does) as well as mouse. */}
        <rect
          x={padL}
          y={padT}
          width={chartW}
          height={chartH}
          fill="transparent"
          data-forecast-scrub={daily?'true':undefined}
          style={{ cursor: 'crosshair', touchAction: daily?'pan-y':'none' }}
          onMouseMove={daily?undefined:e=>setHoverIndex(clientXToIndex(e.clientX))}
          onMouseEnter={daily?undefined:e=>setHoverIndex(clientXToIndex(e.clientX))}
          onMouseLeave={daily?undefined:()=>setHoverIndex(null)}
          onClick={daily?undefined:e=>{if(onSelectDate)onSelectDate(series[clientXToIndex(e.clientX)].date||today);}}
          onTouchStart={daily?undefined:e=>setHoverIndex(clientXToIndex(e.touches[0].clientX))}
          onTouchMove={daily?undefined:e=>setHoverIndex(clientXToIndex(e.touches[0].clientX))}
          onTouchEnd={daily?undefined:()=>{if(onSelectDate&&hoverIndex!==null&&series[hoverIndex])onSelectDate(series[hoverIndex].date||today);}}
          onPointerDown={!daily?undefined:e=>{
            if(e.pointerType==='mouse')return;
            scrubPointer.current=e.pointerId;e.currentTarget.setPointerCapture(e.pointerId);
            setHoverIndex(clientXToIndex(e.clientX));
          }}
          onPointerMove={!daily?undefined:e=>{
            if(e.pointerType==='mouse'||scrubPointer.current===e.pointerId)setHoverIndex(clientXToIndex(e.clientX));
          }}
          onPointerLeave={!daily?undefined:e=>{if(e.pointerType==='mouse')setHoverIndex(null);}}
          onPointerCancel={!daily?undefined:()=>{scrubPointer.current=null;setHoverIndex(null);}}
          onPointerUp={!daily?undefined:e=>{scrubPointer.current=null;choose(clientXToIndex(e.clientX));}}
        />
      </svg>

      {/* Floating Glass Tooltip — rendered into a portal, positioned in real screen
          pixels off the wrap's bounding box, so no ancestor's overflow:hidden can clip it */}
      {activePoint && activeCoord && wrapEl && (!daily||hoverIndex!==null) && createPortal(
        (() => {
          const rect = wrapEl.getBoundingClientRect();
          const leftPct = (activeCoord.x / viewBoxW) * 100;
          const topPct = (activeCoord.y / viewBoxH) * 100;
          const pxX = rect.left + (leftPct / 100) * rect.width;
          const pxY = rect.top + (topPct / 100) * rect.height;
          return (
        <div
          key={hoverIndex}
          className={`forecast-tooltip fc-tooltip-pop${daily?' daily-forecast-tooltip':''}`}
          ref={(node) => {
            if (!node) return;
            const placeTooltip = () => {
              const chartRect = wrapEl.getBoundingClientRect();
              const anchorX = chartRect.left + (activeCoord.x / viewBoxW) * chartRect.width;
              const anchorY = chartRect.top + (activeCoord.y / viewBoxH) * chartRect.height;
              const currentRect = node.getBoundingClientRect();
              const position = positionFloatingTooltip(
                { x: anchorX, y: anchorY },
                { width: currentRect.width, height: currentRect.height },
                { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight },
                topPct < 45
              );
              node.style.left = `${position.left}px`;
              node.style.top = `${position.top}px`;
              node.style.transform = 'none';
              node.style.visibility = 'visible';
            };
            const sizeObserver = new ResizeObserver(placeTooltip);
            sizeObserver.observe(node);
            window.addEventListener('resize', placeTooltip);
            window.addEventListener('scroll', placeTooltip, true);
            placeTooltip();
            void document.fonts.ready.then(placeTooltip);
            return () => {
              sizeObserver.disconnect();
              window.removeEventListener('resize', placeTooltip);
              window.removeEventListener('scroll', placeTooltip, true);
            };
          }}
          style={{
            position: 'fixed',
            left: pxX,
            top: pxY,
            transform: 'none',
            visibility: 'hidden',
            boxSizing: 'border-box',
            maxWidth: `${Math.min(280, Math.max(0, document.documentElement.clientWidth - 16))}px`,
            maxHeight: `${Math.max(0, document.documentElement.clientHeight - 16)}px`,
            overflowY: 'auto',
            whiteSpace: 'normal',
            display: 'block',
          }}
        >
          {daily?<DailyPointDetails point={activePoint} mode={mode} startingCash={totalCash} today={today} simAmount={simAmount}/>
          :activePoint.isOpening ? (
            <>
              <div className="forecast-tooltip-title">
                <span>Starting Balance</span>
                <span className="forecast-tooltip-badge up">Opening</span>
              </div>
              <div className="forecast-tooltip-row">
                <span style={{ color: 'var(--muted)' }}>Current Cash:</span>
                <strong style={{ color: 'var(--ink)' }}>{formatMoney(activePoint.balance)}</strong>
              </div>
              <div className="forecast-tooltip-row sub">
                <span>Safe-to-Spend Today:</span>
                <strong style={{ color: activePoint.safeToSpend > 0 ? '#10b981' : activePoint.safeToSpend < 0 ? '#ef4444' : 'var(--ink)' }}>
                  {formatMoney(activePoint.safeToSpend)}{activePoint.safeToSpend<0&&activePoint.safeToSpendDate?' · lowest on '+DateUtils.formatDisplayDate(activePoint.safeToSpendDate):''}
                </strong>
              </div>
              <div className="forecast-tooltip-row sub">
                <span>Date:</span>
                <span>{activePoint.fullLabel}</span>
              </div>
            </>
          ) : activePoint.isScenario ? (
            <div className="forecast-tooltip-title">Test purchase · {activePoint.fullLabel}</div>
          ) : mode === 'entries' ? (
            <>
              <div className="forecast-tooltip-title">
                <span style={{ maxWidth: '170px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {activePoint.category}
                </span>
                <span className={`forecast-tooltip-badge ${activePoint.type === 'income' ? 'up' : 'down'}`}>
                  {activePoint.type === 'income' ? '▲ +' : '▼ -'}{formatMoney(activePoint.amount || 0)}
                </span>
              </div>
              <div className="forecast-tooltip-row">
                <span style={{ color: 'var(--muted)' }}>Running Cash:</span>
                <strong style={{ color: activePoint.balance < 0 ? '#ef4444' : 'var(--ink)' }}>
                  {formatMoney(activePoint.balance)}
                </strong>
              </div>
              <div className="forecast-tooltip-row sub">
                <span>Date:</span>
                <span>{activePoint.fullLabel}</span>
              </div>
              <div className="forecast-tooltip-row sub">
                <span>Type:</span>
                <span style={{ textTransform: 'capitalize', color: activePoint.type === 'income' ? '#10b981' : '#ef4444', fontWeight: 600 }}>
                  {activePoint.type}
                </span>
              </div>
              <div className="forecast-tooltip-row sub" style={{ marginTop: '5px', borderTop: '1px dashed var(--line)', paddingTop: '4px' }}>
                <span>Safe-to-Spend Here:</span>
                <strong style={{ color: activePoint.safeToSpend > 0 ? '#10b981' : activePoint.safeToSpend < 0 ? '#ef4444' : 'var(--ink)' }}>
                  {formatMoney(activePoint.safeToSpend)}{activePoint.safeToSpend<0&&activePoint.safeToSpendDate?' · lowest on '+DateUtils.formatDisplayDate(activePoint.safeToSpendDate):''}
                </strong>
              </div>
              <div className="forecast-tooltip-row sub">
                <span>Net from Start:</span>
                <span style={{ fontWeight: 700, color: cumChange >= 0 ? '#10b981' : '#ef4444' }}>
                  {sign}{formatMoney(cumChange)} ({cumPct}%)
                </span>
              </div>
            </>
          ) : (
            <>
              <div className="forecast-tooltip-title">
                <span>{activePoint.fullLabel}</span>
                <span className={`forecast-tooltip-badge ${(activePoint.net || 0) >= 0 ? 'up' : 'down'}`}>
                  {(activePoint.net || 0) >= 0 ? '▲' : '▼'} {(activePoint.net || 0) >= 0 ? '+' : ''}{formatMoney(activePoint.net || 0)}
                </span>
              </div>
              <div className="forecast-tooltip-row">
                <span style={{ color: 'var(--muted)' }}>Closing Balance:</span>
                <strong style={{ color: activePoint.balance < 0 ? '#ef4444' : 'var(--ink)' }}>
                  {formatMoney(activePoint.balance)}
                </strong>
              </div>
              {!daily&&<div className="forecast-tooltip-row sub">
                <span>Safe-to-Spend Here:</span>
                <strong style={{ color: activePoint.safeToSpend > 0 ? '#10b981' : activePoint.safeToSpend < 0 ? '#ef4444' : 'var(--ink)' }}>
                  {formatMoney(activePoint.safeToSpend)}{activePoint.safeToSpend<0&&activePoint.safeToSpendDate?' · lowest on '+DateUtils.formatDisplayDate(activePoint.safeToSpendDate):''}
                </strong>
              </div>}
              <div className="forecast-tooltip-row sub">
                <span>Forecast Income ({activePoint.incomeCount || 0}):</span>
                <span style={{ color: '#10b981', fontWeight: 600 }}>+{formatMoney(activePoint.income || 0)}</span>
              </div>
              <div className="forecast-tooltip-row sub">
                <span>Forecast Expenses ({activePoint.expenseCount || 0}):</span>
                <span style={{ color: '#ef4444', fontWeight: 600 }}>-{formatMoney(activePoint.expense || 0)}</span>
              </div>
              <div className="forecast-tooltip-row sub" style={{ marginTop: '5px', borderTop: '1px dashed var(--line)', paddingTop: '4px' }}>
                <span>Net from Start:</span>
                <span style={{ fontWeight: 700, color: cumChange >= 0 ? '#10b981' : '#ef4444' }}>
                  {sign}{formatMoney(cumChange)} ({cumPct}%)
                </span>
              </div>
            </>
          )}

          {!daily && isSimActive && activePoint.isPostSim && (
            <div className="forecast-tooltip-row sub" style={{ borderTop: '1px dashed rgba(245, 158, 11, 0.4)', marginTop: '5px', paddingTop: '4px' }}>
              <span style={{ color: '#f59e0b', fontWeight: 600 }}>With Test Spend (-{formatMoney(simAmount)}):</span>
              <strong style={{ color: activePoint.simulatedBalance < 0 ? '#ef4444' : '#f59e0b' }}>
                {formatMoney(activePoint.simulatedBalance)}
              </strong>
            </div>
          )}
        </div>
          );
        })(),
        document.body
      )}
    </div>
    {firstShortfallPoint&&<p className="cal-note daily-first-shortfall"><span aria-hidden="true" className="daily-first-shortfall-dot"/>First shortfall · {DateUtils.formatDisplayDate(firstShortfallDate!)} · <strong>{preciseMoney(firstShortfallBalance!)}</strong>{mode==='monthly'?' (within-month projection)':''}</p>}
    {daily&&activePoint&&<div className="daily-forecast-selection">
      <label className="daily-scrub-control">Explore {mode==='monthly'?'months':'entries'}
        <input type="range" min="0" max={series.length-1} value={selectedIndex??0} disabled={series.length<2}
         aria-valuetext={activePoint.fullLabel+(activePoint.category?' · '+activePoint.category:'')}
         onChange={e=>choose(Number(e.target.value))}/>
      </label>
      <section className="daily-forecast-readout" aria-label="Selected forecast details" data-selected-balance={activePoint.balance}>
        <DailyPointDetails point={activePoint} mode={mode} startingCash={totalCash} today={today} simAmount={simAmount}/>
      </section>
    </div>}
   </div>
  );
};
