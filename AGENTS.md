# Budget Control v2 — Agent Guidelines & Architecture

This file provides context and operational rules for AI agents working in this repository to prevent hallucinations, reduce token usage, and ensure error-free code generation.

> **Keep this file true.** The directory map and design-token notes below are load-bearing: agents trust them instead of re-reading the tree. If you add, rename, or delete a module, update this file in the same change.

---

## 1. Project Overview & Tech Stack
* **Framework:** React 19 (`react`, `react-dom`) + TypeScript ~6.0 + Vite 8
* **State Management:** Zustand 5 (`src/store/useBudgetStore.ts`)
* **Styling:** Vanilla CSS. Load order in `src/main.tsx`: `styles/base.css` (legacy defaults), `index.css` (shared theme and dialogs), `styles/calendar.css` (workspace), then `styles/daily.css` (Daily skin). Keep constraints in the narrowest layer. Avoid new `!important` rules.
* **Icons:** `lucide-react` (named imports only, so unused icons tree-shake)
* **Linter:** `oxlint` (`npm run lint`)
* **Testing:** `tsx` for engine/store suites, raw Playwright (`playwright` package, no `@playwright/test` runner) for UI

---

## 2. Directory Structure Map
The map groups the active workspace and shared components by feature.

```
src/
├── components/               # Feature-based UI components
│   ├── Calendar/            # Daily workspace, dashboard, ledgers, money views and planning
│   │   └── SalaryPredictor.tsx + SalaryPredictor.css # Salary estimates in Plan
│   ├── Common/              # NativeDialog, Modal, ErrorBoundary, UndoToast, DriveReconnectBanner, editor lease
│   ├── Forecast/            # Interactive ForecastChart
│   ├── Layout/              # Account setup and workspace preferences
│   └── Modals/              # Entry, transfer, payment, project, asset, sync, and backup dialogs
├── engine/                   # Pure financial math. NO React/JSX/Zustand imports.
│   ├── creditCards.ts        # Card detection, settlement dates, dues aggregation
│   ├── creditDueAlerts.ts    # Account-funding shortfall alerts before due dates
│   ├── currency.ts           # Currency/gold rates, conversion, asset valuation, live fetch
│   ├── dateUtils.ts          # Date parsing, formatting, addMonths, daysBetween, money formatters
│   ├── forecast.ts           # Forecast, deficit detection, spend simulation, actual-amount resolution
│   ├── forecastInputs.ts     # Shared pure forecast candidate assembly for previews and live UI
│   ├── entryPayments.ts     # Linked credit-card draws and non-mutating funding previews
│   ├── healthScore.ts        # Financial health score + settled-month analysis + smart insights
│   ├── homeAllocations.ts   # Net Home actuals by payment month using confirmed allocations
│   ├── jobs.ts               # Job invoicing math, job currency formatting
│   ├── migration.ts          # Legacy backup → v2 payload migration (import path)
│   ├── payrollSchedule.ts   # Reconcile pending payroll entries and preserve posted history during schedule edits.
│   ├── payPredictor.ts       # Payroll estimates and deduction schedules. Saved settings and payroll plans use the payPredictor key in financial snapshots and Drive sync.
│   ├── salaryAndInstallments.ts # Salary matrix + installment schedule generation & progress
│   └── tags.ts               # Tag inference
├── hooks/
│   ├── useAppUpdateStatus.ts
│   ├── useForecastCandidates.ts  # Shared salary/installment/credit → forecast candidate pipeline
│   └── useHashRouting.ts         # Hash-based routing (#/cashflow) for back/forward navigation
├── services/
│   ├── googleDriveClient.ts  # Google Drive API client, OAuth PKCE/GIS, folder structure, 401 recovery
│   ├── googleDriveTypes.ts   # Google Drive domain types & telemetry interfaces
│   └── syncEngine.ts         # Unified Sync Engine (single mutex, 4-row OCC, sanity guards, conflict handling)
├── store/
│   ├── slices/               # Domain-specific Zustand slices
│   │   ├── accountsSlice.ts  # Bank balances, credit cards, dues, settlements, transfers
│   │   ├── common.ts         # Shared storage helpers, flags, defaults, snapshot/revert logic
│   │   ├── entriesSlice.ts   # Entries CRUD, draws, actuals, recurring series, salary, installments
│   │   ├── jobsSlice.ts      # ASF, IRQ, part-time jobs, invoicing, payments, settlement
│   │   ├── ratesSlice.ts     # Currencies, gold rates, live fetching, storage valuation
│   │   ├── syncSlice.ts      # Google Drive cloud sync, legacy Gist compatibility, JSON import/export, initStorage
│   │   ├── types.ts          # Slice interface definitions & BudgetStoreState composition
│   │   ├── uiSlice.ts        # Theme, active tab, navigation intents, sidebar state
│   │   └── undoSlice.ts      # Undo/redo stack, runTransaction, snapshot management
│   └── useBudgetStore.ts     # Unified store composition re-exporting slices & auto-sync subscriber
├── types/
│   └── index.ts              # Central type definitions, interfaces, union types
├── styles/
│   ├── base.css              # Legacy base stylesheet (design tokens + component defaults)
│   ├── calendar.css          # Active workspace render tree and reusable design tokens
│   └── daily.css             # Daily palette, Today, bottom navigation and inline payments
├── index.css                 # Live theme & override stylesheet
├── App.tsx                   # Shell: tab switch, modal orchestration, sync/rate effects, shortcuts
├── main.tsx                  # Entry point: StrictMode + ErrorBoundary, imports the shared and Daily styles
└── utils/
    ├── affectedRecords.ts    # Linked-record discovery & cascading delete/clear option builders
    ├── appRefresh.ts         # Service-worker cache purge / update refresh
    ├── recurringDetector.ts  # Recurring-series detection, link/unlink
    ├── storageAdapter.ts     # IndexedDB bridge, localStorage fallback, auto-migration & persistent undo/redo
    └── syncPresentation.ts   # Shared sync status labels, pill classes & connection state
public/                       # PWA assets: manifest.webmanifest, sw.js, 404.html, icons
test/                         # See section 4 — wired individually into npm scripts
```

**Persistence keys** are all `budget-control-*`, declared once in `STORAGE_KEYS` (`src/store/slices/common.ts`, re-exported by `useBudgetStore.ts`). The financial key set is duplicated across roughly 8 places (initial load, `captureFinancialSnapshot`, `persistFinancialSnapshot`, `exportJSON`, `importJSON`, `resetData`, `restoreResetBackup`, `undoImport`, `syncedDataKeys`) — adding a financial field means touching all of them.

---

## 3. Core Architectural Rules

### A. Pure Financial Engine (`src/engine/`)
* Any calculation logic (forecasts, deficits, health scores, interest, settlement dates, recurring schedules) must live strictly in `src/engine/`.
* **Zero UI coupling:** engine modules must NEVER import React, JSX, or Zustand store hooks. They must remain pure deterministic functions.
* **Determinism:** engine functions must not read the ambient clock. Pass `today`/`todayString` in as an optional trailing parameter (see `computeFinancialHealthScore` and `analyzeSettledMonths`) rather than calling `new Date()` inside. Network access also does not belong here; `autoFetchLatestRates` in `currency.ts` is the one historical exception.
* **Money rounding:** round to piastres (`Math.round(v * 100) / 100`) at every accumulation step, and never mix whole-EGP rounding with piastre rounding for the same quantity.
* **Credit Settlement Netting in Historical Analysis:** `analyzeSettledMonths` in `healthScore.ts` must only count the uncovered excess delta (`uncoveredMap.get(entry.id)`) for lump credit settlement entries to avoid double-counting card purchases already accounted for in their swipe months.
* Historical health counts recorded actuals and draws in their actual months; scheduled amounts remain plans. Credit statement IDs retain their original cycle when a payment date is overridden.
* Backup import rejects unsupported emergency `storageDump` exports; it accepts valid empty and account-only backups.
* Persistence failures retain recoverable in-memory values, expose an unsaved banner with retry/export, and prevent sync acknowledgement. Without IndexedDB, writes use localStorage and legacy keys are retained.
* Hydration validates financial collections before replacing state and preserves invalid stored sources for recovery. Legacy installment index actuals/dates migrate using the plan start month and frequency.
* Drive updates read the v2 JSON `etag` field and use v2 media PUT with `If-Match`; missing preconditions stop uploads, and HTTP 412 enters conflict handling. Live Drive enforcement remains separate from mocked coverage.
* **Installment Frequency Amortization:** In `salaryAndInstallments.ts`, `monthlyAmount` must divide the installment amount by `frequency` (`Math.round((amount / freq) * 100) / 100`) so multi-month obligations (quarterly, semi-annual) amortize accurately without distorting monthly burn rates.
* When updating calculation logic, verify engine math immediately:
  ```bash
  npm test
  ```

### B. State Management (`src/store/useBudgetStore.ts`)
* All global application state is coordinated via `useBudgetStore`.
* **Subscribe with a selector.** `const { a, b } = useBudgetStore()` subscribes to the *entire* store, so any `set()` re-renders the component. For anything that re-renders often, use the shallow selector pattern used in `CalendarWorkspace.tsx`:
  ```tsx
  const { accounts, entries, runTransaction } = useBudgetStore(
    useShallow((state) => ({ accounts: state.accounts, entries: state.entries, runTransaction: state.runTransaction }))
  );
  ```
* When adding or updating state actions:
  1. Define the action in `src/types/index.ts` first if modifying payload shapes.
  2. Implement state mutations immutably in the appropriate `src/store/slices/` module.
  3. Ensure persistence and migration handling remain backward compatible.
  4. Wrap multi-step mutations in `runTransaction(label, fn)` so undo/redo reverts them atomically.
  5. Persist through `saveStorage`/`persistFinancialSnapshot`. Never call bare `localStorage.setItem` inside an action: an unguarded `QuotaExceededError` escapes the transaction body and is caught by `runTransaction`'s rollback, silently reverting a legitimate edit.
* **`loadStorage` validates fallback shapes** through `validateFallbackShape` in `common.ts`, including financial collection guards. Keep validation current when adding persisted keys; a generic `as T` cast alone does not validate stored data.
* Use `Common/Modal` for standard dialog chrome or `Common/NativeDialog` when an existing form supplies its own heading and buttons. Mount only while open. The shared wrapper manages the real top layer, dismisses on Escape or a complete outside click, closes before DOM removal, and restores focus. Do not render a raw `<dialog open>`, add full-page blur, animate `overlay` or `display` on dismissal, or intercept native Escape at the application root.
* Transfers use distinct From and To accounts. Selecting the account already in the other field swaps the current pair, and Accounts preselects the selected bank as the source. Changing the pair does not move balances until the user submits.
* History payment corrections update a single qualified EGP draw, its actual total/date and any confirmed bank delta in a single undoable transaction. Do not infer the original debit from a legacy account label or recalculate an old InstaPay fee with today’s rules.
* Top-bar Refresh waits for confirmed local writes and uses `reloadWorkspace` to preserve the offline cache and saved budget. Mark inline edit forms with `data-refresh-draft` so Refresh can ask before discarding the draft. Do not call the cache-purge utility from the top bar.

### C. TypeScript & Type Safety
* Never use `any`. Always use explicit interfaces or discriminated unions defined in `src/types/index.ts`.
* `oxlint` is configured only with `react/rules-of-hooks` and `react/only-export-components`, so `no-explicit-any` and `no-unsafe-*` are **not** enforced today. Do not treat a clean lint run as proof of type discipline.
* Run `npx tsc -b` before finalizing changes to guarantee 0 compiler errors.

### D. Styling & UI Conventions
* Daily page titles and navigation live in `Calendar/CalendarWorkspace.tsx`. Use Daily tokens for workspace changes and keep shared dialog backdrops dim-only. Open new dialogs through `Common/Modal`.
* CSS loads in the order described above. Use `src/styles/daily.css` for Daily-only styles. Keep shared styles in the appropriate shared layer.
* Do not introduce arbitrary inline styles or external CSS libraries. The inline styles that survive today are mostly dynamic values (computed gradients, per-row severity colors) — prefer a class if the value is static.
* Make interactive non-button elements keyboard accessible: `role`, `tabIndex={0}`, and an `onKeyDown` handling Enter/Space, matching the existing `history-summary-clickable-row` pattern.

### E. Navigation Intents & Interactive Deep-Linking (`NavigationIntent`)
* Cross-view navigation must use `useBudgetStore.getState().navigateTo(tab, filters)`.
* Daily ledger deep links use `Calendar/CalendarLedger.tsx` to select the appropriate view, reveal the target entry and scroll it into view. Do not force old filter state onto a navigation intent that needs the full ledger.
* Use semantic buttons for clickable metrics or rows, with keyboard access and visible focus.

---

## 4. Pre-Flight Verification Commands (Run Before Submitting)

To avoid breaking runtime errors and maintain test parity:
1. **Math & Logic Test:** `npm test`
2. **Type Check:** `npm run typecheck`
3. **Lint Check:** `npm run lint`

`npm test` uses synthetic fixtures for math, storage, migration, backup round-trip, undo/redo and sync. `npm run build` runs those tests and type-checking before creating `dist/`.

After `npx playwright install chromium`, run `npm run test:stabilization-ui` (atomic persistence, recovery and offline reload) and `npm run test:ui` (Daily mobile and desktop workflows, filters, native dialog dismissal, and refresh persistence). The GitHub PR workflow runs these and a separate Drive-enabled isolated preview dismissal test. Use `node --import tsx` for standalone engine/store suites. Never place a real backup in the branch or build artifact. See [release checklist](docs/calendar-migration-checklist.md).

---

## 5. Token Budgeting & TPM Discipline (Strictly Under 2M TPM)

To prevent API rate-limit errors and token exhaustion:
* **Targeted File Reads:** Never dump entire large source files. Files exceeding 150 lines or 10KB must be queried using `grep` or read in narrow slices using bounded line ranges (`view_range`).
* **Paced Tool Calls:** Do not issue rapid-fire massive tool batches. Keep tool execution batches to at most 2–3 actions per turn.
* **Subagent Restraint:** Do not launch background or subagent processes unless strictly requested by the user. Subagents duplicate prompt context and consume tokens rapidly.
* **Compact Command Output:** Run targeted test files (e.g. `npx tsx test/verifyMath.mjs`) during iteration rather than full verbose audit suites unless performing the final pre-flight check. Avoid unneeded directory or file tree dumps.
* **Incremental Context:** Prefer reading only files directly implicated by the task. Re-use existing directory structure maps from this file instead of re-listing repository folders.


* Cleared forecast dismissals remain in `deletedForecasts` for every forecast calculation. `clearedForecasts` tracks the inspector-only hidden subset and is persisted, synced, exported, and undoable. Only Restore removes suppression.

* Salary forecast merging: legacy saved salary schedules (arbitrary IDs) define their own end date. Dated virtual salary IDs represent individual overrides and must not truncate the generated schedule. Archived occurrences prevent regeneration without changing payments or balances.

* Cross-tab hydration persists legacy actual-key migration only when values change. Persistence status listeners fire asynchronously on status transitions, and localStorage fallback deletion removes the durable key.
