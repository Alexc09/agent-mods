// The panel's styles, copied from My setup's panel (src/view/css.ts there) with what this panel uses.
// Colours come from Orca's theme variables; green for "on" is My setup's own.
export const PANEL_CSS = `
:root{--mp-on:#4caf7a;--mp-pill:rgba(127,127,127,.14)}
html.dark{--mp-pill:rgba(255,255,255,.1)}
html,body{margin:0;padding:0;background:var(--orca-background);color:var(--orca-foreground);
  font:14px/20px var(--orca-font-sans,system-ui,sans-serif);overflow-x:hidden}
#mp{padding:12px;box-sizing:border-box}
button{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer;text-align:left}
button:disabled{cursor:default;opacity:.6}
button:focus-visible{outline:2px solid var(--orca-ring);outline-offset:2px}
.card{border:1px solid var(--orca-border);border-radius:10px;padding:10px 12px;margin-bottom:12px;
  background:var(--orca-card);color:var(--orca-card-foreground);display:flex;flex-direction:column;gap:2px}
.card-title{font-weight:600;margin-bottom:4px}
.row{display:flex;justify-content:space-between;align-items:center;gap:8px;min-width:0}
.left{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.right{flex-shrink:0;white-space:nowrap;display:flex;gap:8px;align-items:center}
.strong{font-weight:600}
.dim{color:var(--orca-muted-foreground)}
.wrap{white-space:normal;overflow-wrap:anywhere}
.one{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.on{color:var(--mp-on)}
.error-text{color:var(--orca-destructive,#d9534f)}
.message{margin-bottom:10px}
.list{display:flex;flex-direction:column;gap:10px}
.item{display:flex;flex-direction:column;gap:1px;min-width:0}
.item.off .strong{font-weight:500;color:var(--orca-muted-foreground)}
.note{font-size:12px;line-height:16px}
.foot{font-size:12px;line-height:16px;margin-top:8px}
.nav{display:flex;justify-content:flex-end}
.plain{color:var(--orca-muted-foreground)}
.plain:hover,.framed:hover{color:var(--orca-foreground)}
.framed{padding:3px 10px;border-radius:8px;background:var(--mp-pill);color:var(--orca-muted-foreground);min-width:44px;text-align:center}
.danger{color:var(--orca-destructive,#d9534f)}
.confirm{margin-top:4px;padding:6px 8px;border-radius:6px;background:var(--mp-pill)}
.actions{display:flex;gap:8px;margin-top:6px}
.footer{margin:4px 0 8px}
`
