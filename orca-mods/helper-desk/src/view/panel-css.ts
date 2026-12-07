// The panel's styles. Colours come from Orca's theme variables; the fixed ones are the mod's own
// (the floe's ink and bubbles, the plan bar's track and ticks), so the panel looks like the mod's pane.
export const PANEL_CSS = `
:root{--hd-track:#ece9fb;--hd-tick:#c9c2f0;--hd-pill:rgba(127,127,127,.14)}
html.dark{--hd-track:#2a2640;--hd-tick:#4c4470;--hd-pill:rgba(255,255,255,.1)}
html,body{margin:0;padding:0;background:var(--orca-background);color:var(--orca-foreground);
  font:14px/20px var(--orca-font-sans,system-ui,sans-serif);overflow-x:hidden}
#hd{padding:12px;box-sizing:border-box}
hd-svg{display:inline-block;vertical-align:middle;flex-shrink:0}
button{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer;text-align:left}
button:focus-visible,select:focus-visible{outline:2px solid var(--orca-ring);outline-offset:2px}
.dim{color:var(--orca-muted-foreground)}
.empty{padding:8px 0;display:flex;flex-direction:column;gap:4px}
.note{margin-bottom:8px}
.picker{display:flex;gap:8px;align-items:center;margin-bottom:8px}
.picker select{flex:1;min-width:0;font:inherit;color:var(--orca-foreground);background:var(--orca-card);
  border:1px solid var(--orca-input);border-radius:var(--orca-radius,6px);padding:2px 4px}
.band{margin-bottom:10px}
.card-band{margin-top:6px;overflow:hidden}
.band-line{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.head{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px}
.status{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tabs{display:flex;gap:4px;flex-shrink:0}
.tab{padding:4px 10px;border-radius:8px;color:var(--orca-muted-foreground)}
.tab.on{background:var(--hd-pill);color:var(--orca-foreground)}
.framed{padding:4px 10px;border-radius:8px;background:var(--hd-pill);color:var(--orca-muted-foreground);flex-shrink:0}
.tab:hover,.framed:hover,.plain:hover{color:var(--orca-foreground)}
.card{display:flex;gap:12px;border:1px solid var(--orca-border);border-radius:10px;padding:12px;margin-bottom:12px;
  background:var(--orca-card);color:var(--orca-card-foreground)}
.card.live{border-width:1.5px;padding:11.5px}
.pet{width:48px;flex-shrink:0}
.body{flex:1;min-width:0}
.row{display:flex;justify-content:space-between;gap:8px}
.title{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mark{font-weight:600}
.who{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.meta{white-space:nowrap;flex-shrink:0}
.leadrow{display:flex;align-items:center;gap:6px;margin-top:8px;font-weight:600}
.lead{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lead:not(.live){font-weight:400}
.pulse{font-weight:400;letter-spacing:1px;flex-shrink:0}
.hist{padding-left:12px;color:var(--orca-muted-foreground);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bar{margin-top:8px;line-height:0}
.steps-toggle{padding-left:8px;font-size:13px}
.steps{margin-top:2px}
.step{display:flex;gap:8px;white-space:nowrap}
.step .tag{width:72px;flex-shrink:0;overflow:hidden;text-overflow:ellipsis}
.step .label{min-width:0;overflow:hidden;text-overflow:ellipsis}
.summary{display:block;width:100%;margin:-2px 0 12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tiles{display:flex;gap:8px;margin-bottom:12px}
.tile{flex:1;min-width:0;border:1px solid var(--orca-border);border-radius:10px;padding:10px 12px;background:var(--orca-card)}
.tile>div{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tile-value{font-weight:600}
.hint{margin-top:4px}
.others{margin-top:16px}
.others-head{font-weight:600;margin-bottom:8px}
.other .leadrow{margin-top:6px}
.task{margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.agents-more{display:block;margin:-4px 0 12px}
.cl-title{font-weight:600}
.group-head{display:block;padding-left:14px}
.item{display:flex;gap:6px;padding-left:28px;white-space:nowrap}
.item-mark{flex-shrink:0}
.item-text{min-width:0;overflow:hidden;text-overflow:ellipsis}
.more{display:block;padding-left:36px}
.floe{position:relative;overflow:hidden;margin-bottom:12px;border-radius:10px}
.floe-back{position:absolute;top:0;left:50%;width:2000px;margin-left:-1000px;line-height:0}
.floe-art{position:absolute;top:0;left:50%}
.pen{position:absolute;display:flex;flex-direction:column;align-items:center}
.pen-name{color:#17223a;font-size:12px;line-height:14px;font-weight:600;white-space:nowrap}
.pen-name.main{font-weight:700}
.say{position:absolute;display:flex;flex-direction:column}
.say-box{box-sizing:border-box;background:#fff;border:1.3px solid #2b3445;border-radius:8px;color:#1d2433;
  font-size:14px;line-height:20px;padding:4px 8px;overflow:hidden}
.say-box{display:flex;flex-direction:column;align-items:center}
.say-box>div{max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.say-tail{line-height:0;margin-top:-1.3px}
.floe-more{position:absolute;right:8px;bottom:0;background:#fff;border:1.3px solid #2b3445;border-radius:8px;color:#1d2433;padding:0 8px}
`
