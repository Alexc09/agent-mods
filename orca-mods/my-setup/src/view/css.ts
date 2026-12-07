// The panel's styles. Colours come from Orca's theme variables; the fixed ones are the mod's own
// (green for "on", the accent orange), mid-tones that read on light and dark alike.
export const PANEL_CSS = `
:root{--ms-on:#4caf7a;--ms-accent:#d97757;--ms-pill:rgba(127,127,127,.14)}
html.dark{--ms-pill:rgba(255,255,255,.1)}
html,body{margin:0;padding:0;background:var(--orca-background);color:var(--orca-foreground);
  font:14px/20px var(--orca-font-sans,system-ui,sans-serif);overflow-x:hidden}
#ms{padding:12px;box-sizing:border-box}
button{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer;text-align:left}
button:focus-visible,select:focus-visible{outline:2px solid var(--orca-ring);outline-offset:2px}
.picker{display:flex;margin-bottom:10px}
.picker select{flex:1;min-width:0;font:inherit;color:var(--orca-foreground);background:var(--orca-card);
  border:1px solid var(--orca-input);border-radius:var(--orca-radius,6px);padding:3px 6px}
.card{border:1px solid var(--orca-border);border-radius:10px;padding:10px 12px;margin-bottom:12px;
  background:var(--orca-card);color:var(--orca-card-foreground);display:flex;flex-direction:column;gap:2px}
.card-title{font-weight:600;margin-bottom:4px}
.sub-title{margin-top:10px}
.tool-head{font-weight:600;font-size:12px;letter-spacing:.04em;text-transform:uppercase;color:var(--orca-muted-foreground);margin:16px 0 6px}
.body>.tool-head:first-child{margin-top:4px}
.row{display:flex;justify-content:space-between;align-items:baseline;gap:8px;min-width:0}
.row.top{align-items:flex-start}
.left{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.right{flex-shrink:0;white-space:nowrap;display:flex;gap:8px;align-items:baseline}
.grow{flex:1;min-width:0}
.strong{font-weight:600}
.dim{color:var(--orca-muted-foreground)}
.wrap{white-space:normal;overflow-wrap:anywhere}
.accent{color:var(--ms-accent)}
.on{color:var(--ms-on)}
.error-text{color:var(--orca-destructive,#d9534f)}
.about{margin-bottom:6px}
.lead-note{margin-bottom:10px}
.list{display:flex;flex-direction:column;gap:10px}
.item,.entry{display:flex;flex-direction:column;gap:1px;min-width:0}
.item.off .strong{font-weight:500}
.nav{display:flex;justify-content:flex-end}
.nav.left-nav{justify-content:flex-start}
.plain{color:var(--orca-muted-foreground)}
.plain:hover,.framed:hover{color:var(--orca-foreground)}
.plain.dim{opacity:.75}
.framed{padding:3px 10px;border-radius:8px;background:var(--ms-pill);color:var(--orca-muted-foreground)}
.footer{margin:4px 0 8px;display:flex;flex-direction:column;gap:4px}
.total{font-size:24px;line-height:30px;font-weight:600}
.full{white-space:pre-wrap;overflow-wrap:anywhere;margin:4px 0;padding:6px 8px;border-radius:6px;background:var(--ms-pill)}
.toggle .left{display:flex;gap:12px}
.hours-pick{gap:6px}
.toggle.providers .left{flex-wrap:wrap;row-gap:2px}
.chart{line-height:0;margin:4px 0}
.chart.bar{margin:2px 0 0}
.figures{font-size:12px;line-height:16px}
.ms-chart{display:block;overflow:visible}
.ms-t{fill:var(--orca-muted-foreground);font-size:10px}
.ms-b{font-weight:700;fill:var(--orca-foreground)}
.ms-a{stroke:var(--orca-muted-foreground);stroke-opacity:.35;stroke-width:1}
.en{display:none}
@media (max-width:400px){.ew{display:none}.en{display:inline}}
`
