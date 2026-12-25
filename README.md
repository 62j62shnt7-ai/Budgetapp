# Budget Control · Daily

Budget Control is a local-first personal budget and liquidity forecasting app. Daily is the current workspace: it brings balances, near-term commitments and card funding into one view, with detailed ledgers and planning a tap away.

[Open Budget Control](https://62j62shnt7-ai.github.io/Budgetapp/)

## Find your way around

| View | What it does |
| --- | --- |
| **Today** | Review available cash, net worth, card dues, Home allocations and upcoming commitments. Explore daily cash flow in **Forecast**, inspect dates on the chart, or run a what-if purchase without saving it. |
| **Activity** | Search transactions, filter by month, type, account, category or tag, and review monthly totals and the collapsible spending breakdown. The net cash total separates cash out, card purchases and repayments. |
| **Cards** | Review current and next statements, due dates, eligible funding and shortfalls. Open a statement to record a partial or full payment. |
| **Accounts** | See liquid balances and CDs, with foreign-currency holdings shown separately. Preview and record transfers, review reversals and manage InstaPay fee rules. |
| **More → Plan** | Review scheduled entries, record partial actuals, and manage the salary schedule, installments and recurring commitments. |
| **More → Assets / Rates** | Track cash, vault, currency and gold holdings and set the applicable exchange and valuation rates. |
| **More → Projects / Shortfalls** | Track work, project expenses and receivables; inspect overdue obligations and projected cash gaps. |
| **More → Workspace** | Back up or restore data, export CSV, change appearance and manage Google Drive sync. |

On phones, the main tabs and quick expense action sit at the bottom. Use the top-bar **Refresh app** button to reload or apply a waiting update without clearing saved budget data or the offline cache. Account, category and tag filters ignore capitalization. Undo/Redo counters and the Drive status are available in the workspace header. Values marked as projections are not recorded transactions.

### Pay a planned entry by credit card

In **Plan**, open **+ Payment** on an eligible EGP expense. Enter the amount and payment date, then select a bank account, **CIB Credit**, or **HSBC Credit**. The comparison shows the signed minimum cash balance over your dashboard's forecast horizon, the projected card statement due date, and any funding shortfall. A preview never changes saved data.

A card-funded payment consumes only the paid part of the original plan and increases the matching card statement based on the purchase date. It does not reduce bank cash or create a duplicate expense. The card's cash outflow occurs at settlement; mixed bank and card payments stay in one entry's **Payment breakdown**. The Home target remains a soft limit; card-funded Home payments are not cash available for other Home allocations. Card limits, merchant eligibility and repayment terms must still be checked separately. A fixed, closed or dismissed statement must be reviewed before adding a linked charge; the app will not silently overwrite it.

**Safe to Spend / Room to spend** displays the signed lowest projected cash balance, including negative shortfalls, with the date. Card funding can shift a cash shortfall later rather than resolve it. Account-specific transfer warnings remain separate.

### Correct a partial payment

In **Activity (History)**, select the posted entry, turn on **Admin actions**, then open **Payment breakdown** and choose **Edit** next to the payment. Change its amount or date without replacing the other payments. Budget updates the recorded total and adjusts the original bank balance by only the difference when the original debit is known. For older payments, confirm the original funding before changing the amount. Date corrections don’t move cash. Use **Undo** to reverse the edit. Card settlements, foreign currency, Home-funded payments and other linked workflows keep their existing controls.

### Keyboard shortcuts

Use **Ctrl/⌘ + K** for commands, **E** for an expense, **I** for income, **L** for a bridge loan and **T** for an account transfer. **/** focuses ledger search when available; **Esc** closes the active dialog.

## Back up and sync

- **Backup → Export Backup (JSON)** makes a portable copy. Use **Import Backup (JSON)** to restore; back up the current data before replacing it. CSV is for analysis, not a full restore.
- Data is saved in this browser, normally in IndexedDB. An app update is not a data reset. Different browsers and origins have separate local data, even if they show the same UI.
- Google Drive is optional and uses the existing **Budget Control / budget-data.json** file. First sign-in checks Drive before uploading; conflicting populated copies require a choice. A failed read is not treated as an empty budget. Turn off auto-sync to use manual **Pull Live** and **Push Live**.
- When checking an upgrade with a real budget, keep a JSON backup, use one writing tab at a time, and confirm which copy is newer before resolving a conflict. Never commit real backups, OAuth credentials or tokens.

## Develop and test

Use Node.js **22.12+** on the Node 22 line used by CI. The app uses React, TypeScript, Vite, Zustand, IndexedDB and Playwright.

```bash
npm ci
npm run dev
npm run lint
npm run build
npx playwright install chromium
npm run test:stabilization-ui
npm run test:ui
```

Vite prints the local URL. The macOS and Windows launchers, [run-app.command](run-app.command) and [run-app.bat](run-app.bat), can also start the development server. `npm run build` runs the engine and store suites, type-checks the app, then emits `dist/`. The checked-in fixtures are synthetic. The Daily browser suite tests mobile through desktop, including the ledger and case-insensitive filters; the stabilization suite covers persistence and offline recovery. GitHub runs these on PRs.

The active Daily workspace lives under `src/components/Calendar/` with design styles in `src/styles/calendar.css` and `src/styles/daily.css`. Shared dialogs live under `src/components/Common/` and `src/components/Modals/`. The engine is in `src/engine/`, state in `src/store/`, and Drive sync in `src/services/`. See [contributor guidance](AGENTS.md) and the [migration checklist](docs/calendar-migration-checklist.md).

### Preview and release

- An isolated preview uses `VITE_BUDGET_PREVIEW=true` on a separate HTTPS origin. Drive is off by default. For an owner-authorized test only, also set `VITE_BUDGET_PREVIEW_DRIVE=true`; allow that exact origin in the Google OAuth client. This preview defaults to manual sync and does not automatically create a budget file on first sign-in.
- Production is the regular build, without either preview flag. A push to `main` runs the [GitHub Pages deployment](.github/workflows/deploy.yml). Check the PR build and browser results first, and verify the old URL and existing local data after deployment.
- Revert the release commit and let Pages redeploy if the code needs to roll back. A code rollback does not reverse changes already made to a local or Drive budget.

All rights reserved.
