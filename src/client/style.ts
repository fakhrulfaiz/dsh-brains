/** Layout only; colours and type are the harness's own tokens, so light and dark follow it. */
export const CSS = `
.cla-page { display: flex; flex-direction: column; gap: 16px; width: 100%; min-width: 0; max-width: 720px; padding: 8px 0; color: var(--dsw-alias-label-primary); font-size: 14px; line-height: 22px; }
.cla-title { margin: 0; font-size: 18px; line-height: 28px; font-weight: 500; }
.cla-card { display: flex; flex-direction: column; gap: 12px; min-width: 0; padding: 14px 16px; border: 0.5px solid var(--dsw-alias-settings-card-stroke); border-radius: var(--dsw-radius-xl); background: var(--dsw-alias-settings-card-fill); }
.cla-head { display: flex; align-items: center; gap: 12px; }
.cla-name { flex: 1; min-width: 0; margin: 0; font-size: 14px; line-height: 22px; font-weight: 500; overflow-wrap: anywhere; }
.cla-status { display: flex; align-items: center; gap: 8px; min-height: 28px; color: var(--dsw-alias-label-secondary); }
.cla-status > span[role='status'] { min-width: 0; overflow-wrap: anywhere; }
.cla-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; }
.cla-label { flex: none; width: 72px; color: var(--dsw-alias-label-secondary); }
.cla-grow { flex: 1 1 180px; min-width: 0; }
.cla-code { flex: 1 1 180px; min-width: 0; margin: 0; padding: 5px 10px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md); font: 12px/20px var(--ds-font-family-code, monospace); overflow-wrap: anywhere; user-select: all; }
.cla-device { padding: 6px 14px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md); font: 600 22px/32px var(--ds-font-family-code, monospace); letter-spacing: 0.08em; white-space: nowrap; user-select: all; }
.cla-page .cla-icon { width: 28px; height: 28px; padding: 0; flex: none; color: var(--dsw-alias-label-secondary); }
.cla-select { display: inline-flex; align-items: center; justify-content: space-between; gap: 8px; max-width: 100%; min-height: 32px; padding: 4px 10px; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-1); color: inherit; font: inherit; text-align: left; cursor: pointer; }
.cla-select:disabled { cursor: default; opacity: 0.5; }
.cla-fold { display: inline-flex; align-items: center; gap: 4px; align-self: flex-start; margin-left: -4px; padding: 2px 4px; border: 0; border-radius: var(--dsw-radius-xs); background: none; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 13px; cursor: pointer; }
.cla-more { display: flex; flex-direction: column; gap: 10px; }
.cla-link { color: var(--dsw-alias-link); font-weight: 500; }
.cla-error { margin: 0; color: var(--dsw-alias-state-error-primary); overflow-wrap: anywhere; }
.cla-dim { color: var(--dsw-alias-label-tertiary); }
.cla-select:focus-visible, .cla-fold:focus-visible, .cla-link:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 1px; }
@media (max-width: 767px) { .cla-label { width: 100%; } .cla-page input { font-size: 16px; } }
`
