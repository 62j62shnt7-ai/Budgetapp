# Daily migration and release checklist

Compare the Daily workspace with the legacy build at `6f4229e` using the same backup and forecast date. Daily changes navigation and layout while keeping the existing storage and Drive file compatible. The release also includes deliberate fixes to settlement, restoration, transfer and sync behavior.

| Legacy workflow | Daily destination and acceptance check |
| --- | --- |
| Dashboard and forecast | **Today**: match balances, upcoming cash flow and Home allocations. Verify chart navigation, date details and a what-if that leaves the backup unchanged. |
| Cash Flow and installments | **Plan**: verify remaining tranches, inline partial payment, recurring edits and the collapsible salary schedule. |
| History | **Activity**: check month/account/category/tag filters, monthly cash totals and drill-downs. Verify that card purchases are not counted again as cash out and fees are included where applicable. |
| Credit due and deficits | **Cards / Shortfalls**: verify dates, partial and full payments, funding warnings and bridge options. |
| Accounts and FX | **Accounts / Assets / Rates**: verify balances, foreign holdings, transfers, fees and reversals without double counting FX as liquid EGP. |
| Jobs | **Projects**: verify work, expenses, receivables and linked payment destinations. |
| Backups and sync | **Workspace**: confirm JSON round-trip, safe conflict choices, and dismissal of the Drive dialog without a stuck overlay. |

## Before merging
- Run `npm run lint`, `npm run build`, `npm run test:stabilization-ui` and `npm run test:ui`.
- Compare against the legacy build using a backup held outside the repo, or use the synthetic fixtures. Never commit or publish personal financial data.
- Verify sign-in and a sync round-trip on a separate, owner-only HTTPS test origin before switching production. Keep a JSON backup; serialize writers during the test. Mocked tests do not verify real Google Drive access.
- Confirm the production build does not use preview flags. The production OAuth origin and budget filename are unchanged.

## After merging
- Check the Pages workflow and verify the existing URL serves Daily after updating the app.
- On a device with the old app's data, check key balances, forecasts and card amounts before writing. Do not clear browser storage to force an update.
- If code must be rolled back, revert the merge and redeploy. Restore a budget backup only if data needs restoration and the current copy has also been backed up.
