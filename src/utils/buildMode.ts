// Normal previews are local-only. The explicit test build opts into Drive,
// while keeping other preview safeguards and defaulting to manual sync.
export const IS_BUDGET_PREVIEW = import.meta.env?.VITE_BUDGET_PREVIEW === 'true';
export const DRIVE_AVAILABLE = !IS_BUDGET_PREVIEW || import.meta.env?.VITE_BUDGET_PREVIEW_DRIVE === 'true';
