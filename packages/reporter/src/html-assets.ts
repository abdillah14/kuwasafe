/** Stylesheet for the dashboard. Light and dark themes follow the OS, and a button can override them. */
export const STYLE = `
:root{--bg:#f4f6f9;--card:#fff;--text:#1b1f24;--muted:#5f6a76;--border:#dde2e8;--ok:#1a7f37;--bad:#cf222e;--warn:#9a6700;--info:#0969da;--bar:#e6e9ee;--shadow:0 1px 2px rgba(16,24,40,.06),0 1px 3px rgba(16,24,40,.08);--hero:linear-gradient(135deg,#0969da 0%,#6f42c1 100%)}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#0d1117;--card:#161b22;--text:#e6edf3;--muted:#8b949e;--border:#30363d;--ok:#3fb950;--bad:#f85149;--warn:#d29922;--info:#58a6ff;--bar:#21262d;--shadow:none;--hero:linear-gradient(135deg,#1f6feb 0%,#8957e5 100%)}}
:root[data-theme=dark]{--bg:#0d1117;--card:#161b22;--text:#e6edf3;--muted:#8b949e;--border:#30363d;--ok:#3fb950;--bad:#f85149;--warn:#d29922;--info:#58a6ff;--bar:#21262d;--shadow:none;--hero:linear-gradient(135deg,#1f6feb 0%,#8957e5 100%)}
*{box-sizing:border-box}html{scroll-behavior:smooth;scroll-padding-top:64px}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
a{color:var(--info)}main{max-width:1180px;margin:0 auto;padding:0 16px 64px}
.hero{background:var(--hero);color:#fff;padding:28px 16px 22px}.hero-in{max-width:1180px;margin:0 auto;display:flex;gap:16px;align-items:center;flex-wrap:wrap;justify-content:space-between}
.hero h1{font-size:1.5rem;margin:0;font-weight:700}.hero .sub{margin:4px 0 0;opacity:.85;font-size:.9rem}
.pill{display:inline-flex;align-items:center;gap:6px;padding:6px 14px;border-radius:999px;font-weight:700;background:rgba(255,255,255,.18);backdrop-filter:blur(4px)}
.pill.pass::before{content:"✔"}.pill.fail::before{content:"✖"}
nav.top{position:sticky;top:0;z-index:5;background:var(--card);border-bottom:1px solid var(--border);box-shadow:var(--shadow)}
nav.top .in{max-width:1180px;margin:0 auto;padding:0 16px;display:flex;gap:4px;align-items:center;overflow-x:auto}
nav.top a{padding:12px 12px;text-decoration:none;color:var(--muted);font-weight:600;white-space:nowrap;border-bottom:2px solid transparent}nav.top a:hover{color:var(--text);border-bottom-color:var(--info)}
nav.top .badge.warn{background:var(--warn)}nav.top .badge{display:inline-block;min-width:1.4em;padding:0 6px;margin-left:6px;border-radius:999px;background:var(--bad);color:#fff;font-size:.75rem;text-align:center}
nav.top button{margin-left:auto}
button,select{font:inherit;color:var(--text);background:var(--card);border:1px solid var(--border);border-radius:8px;padding:6px 10px;cursor:pointer}button:hover{border-color:var(--info)}
section{margin-top:32px}h2{font-size:1.2rem;margin:0 0 14px;display:flex;align-items:center;gap:10px}h3{font-size:1rem;margin:0 0 10px}
.muted{color:var(--muted)}.ok{color:var(--ok)}.bad{color:var(--bad)}.warn{color:var(--warn)}.info{color:var(--info)}.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px}.card,.panel{background:var(--card);border:1px solid var(--border);border-radius:12px;box-shadow:var(--shadow)}
.card{padding:14px}.card .n{font-size:1.65rem;font-weight:700;line-height:1.2}.card .l{color:var(--muted);font-size:.82rem}.card .d{font-size:.78rem;margin-top:2px}
.panel{padding:16px}.grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:16px;margin-top:16px}
.gauge,.donut{flex-shrink:0}.donut-wrap{display:flex;gap:18px;align-items:center;flex-wrap:wrap}.donut .track,.gauge .track{stroke:var(--bar)}.donut-n{font-size:26px;font-weight:700;fill:var(--text)}.donut-c{font-size:11px;fill:var(--muted)}.gauge-n{font-size:15px;font-weight:700;fill:var(--text)}
.legend{list-style:none;margin:0;padding:0;display:grid;gap:4px;font-size:.9rem}.legend li{display:flex;align-items:center;gap:8px}.legend i{width:10px;height:10px;border-radius:3px;display:inline-block}
.stroke-ok{stroke:var(--ok)}.stroke-bad{stroke:var(--bad)}.stroke-warn{stroke:var(--warn)}.stroke-info{stroke:var(--info)}.stroke-muted{stroke:var(--muted)}
.fill-ok{fill:var(--ok);background:var(--ok)}.fill-bad{fill:var(--bad);background:var(--bad)}.fill-warn{fill:var(--warn);background:var(--warn)}.fill-info{fill:var(--info);background:var(--info)}.fill-muted{fill:var(--muted);background:var(--muted)}
.chart{width:100%;height:auto;max-height:200px;display:block}.chart .grid{stroke:var(--border);stroke-width:1;vector-effect:non-scaling-stroke}
.hbars{display:grid;gap:8px}.hbar{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr) auto;gap:10px;align-items:center;font-size:.88rem}
.hbar .lbl{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.hbar .track-h{height:8px;background:var(--bar);border-radius:4px;overflow:hidden}.hbar .track-h i{display:block;height:100%;border-radius:4px}.hbar .val{color:var(--muted);font-variant-numeric:tabular-nums}
.chips{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 12px}.chip{padding:3px 10px;border-radius:999px;font-size:.82rem;font-weight:600;border:1px solid var(--border);background:var(--card)}
.chip.ok{color:var(--ok)}.chip.bad{color:var(--bad)}.chip.warn{color:var(--warn)}
.table-wrap{overflow-x:auto;background:var(--card);border:1px solid var(--border);border-radius:12px;box-shadow:var(--shadow)}table{border-collapse:collapse;width:100%;min-width:560px}
th,td{padding:8px 12px;text-align:left;border-bottom:1px solid var(--border);vertical-align:top}th{font-size:.76rem;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);white-space:nowrap}
th[data-sort]{cursor:pointer;user-select:none}th[data-sort]:hover{color:var(--text)}tbody tr:last-child td{border-bottom:0}td.num{font-variant-numeric:tabular-nums;white-space:nowrap}
.bar{display:inline-block;width:80px;height:8px;background:var(--bar);border-radius:4px;overflow:hidden;vertical-align:middle;margin-right:8px}.bar i{display:block;height:100%}
details{background:var(--card);border:1px solid var(--border);border-radius:12px;margin-bottom:8px;box-shadow:var(--shadow)}summary{cursor:pointer;padding:10px 14px;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
summary .path{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.9rem;word-break:break-all;flex:1}.dur{color:var(--muted);font-size:.85rem}
.tests{margin:0;padding:0 14px 12px;list-style:none}.tests li{padding:5px 0;border-top:1px solid var(--border);display:flex;gap:8px;flex-wrap:wrap}.tests .s,summary .s{width:1.2em;text-align:center}
pre{margin:6px 0 0;padding:10px;background:var(--bg);border:1px solid var(--border);border-radius:8px;overflow-x:auto;white-space:pre-wrap;word-break:break-word;font-size:.82rem;flex-basis:100%}
.fail-card{border-left:4px solid var(--bad)}.fail-card summary{align-items:flex-start}.fail-card .name{font-weight:600;flex:1;min-width:200px}.fail-card .where{color:var(--muted);font-size:.82rem;width:100%}
.controls{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:12px}input[type=search]{padding:7px 12px;border:1px solid var(--border);border-radius:8px;background:var(--card);color:var(--text);min-width:220px;font:inherit}
.empty{padding:24px;text-align:center;color:var(--muted)}.good{padding:14px 16px;border-radius:12px;background:color-mix(in srgb,var(--ok) 12%,transparent);color:var(--ok);font-weight:600}
footer{margin-top:48px;color:var(--muted);font-size:.85rem}
@media (max-width:640px){.hero h1{font-size:1.2rem}.card .n{font-size:1.3rem}.bar{width:50px}.hbar{grid-template-columns:minmax(0,1fr) auto}.hbar .track-h{grid-column:1/-1;order:3}}
@media print{nav.top,.controls,button{display:none!important}details>*{display:block}.hero{color:#000;background:none}}
`;

/** Progressive enhancement only: every section is readable and every `<details>` works without it. */
export const SCRIPT = `
(function(){
  var doc=document,root=doc.documentElement;
  var theme=doc.getElementById('theme');
  if(theme)theme.addEventListener('click',function(){var dark=root.getAttribute('data-theme')==='dark'||(!root.getAttribute('data-theme')&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches);root.setAttribute('data-theme',dark?'light':'dark');});
  var q=doc.getElementById('q'),status=doc.getElementById('status'),order=doc.getElementById('order');
  var list=doc.getElementById('files');
  var items=list?[].slice.call(list.querySelectorAll('details[data-file]')):[];
  function apply(){
    var term=(q&&q.value||'').toLowerCase(),want=status?status.value:'all';
    items.forEach(function(d){
      var st=d.getAttribute('data-status'),hay=(d.getAttribute('data-file')+' '+d.getAttribute('data-names')).toLowerCase();
      var okStatus=want==='all'||st===want||(want==='skipped'&&st==='skipped');
      d.style.display=(okStatus&&hay.indexOf(term)!==-1)?'':'none';
    });
  }
  function sortItems(){
    if(!order||!list)return;var key=order.value;
    var rank={failed:0,passed:1,skipped:2};
    items.sort(function(a,b){
      if(key==='duration')return Number(b.getAttribute('data-duration'))-Number(a.getAttribute('data-duration'));
      if(key==='tests')return Number(b.getAttribute('data-tests'))-Number(a.getAttribute('data-tests'));
      if(key==='path')return a.getAttribute('data-file')<b.getAttribute('data-file')?-1:1;
      return (rank[a.getAttribute('data-status')]-rank[b.getAttribute('data-status')])||(a.getAttribute('data-file')<b.getAttribute('data-file')?-1:1);
    });
    items.forEach(function(d){list.appendChild(d);});
  }
  if(q)q.addEventListener('input',apply);
  if(status)status.addEventListener('change',apply);
  if(order)order.addEventListener('change',sortItems);
  function toggle(open){items.forEach(function(d){d.open=open;});}
  var ex=doc.getElementById('expand'),co=doc.getElementById('collapse');
  if(ex)ex.addEventListener('click',function(){toggle(true);});
  if(co)co.addEventListener('click',function(){toggle(false);});
  var table=doc.getElementById('covtable');
  if(table){
    var body=table.tBodies[0];
    var cq=doc.getElementById('cq'),low=doc.getElementById('low');
    function covFilter(){
      var term=(cq&&cq.value||'').toLowerCase(),only=low&&low.checked;
      [].slice.call(body.rows).forEach(function(r){
        var show=r.getAttribute('data-path').toLowerCase().indexOf(term)!==-1&&(!only||Number(r.getAttribute('data-lines'))<80);
        r.style.display=show?'':'none';
      });
    }
    if(cq)cq.addEventListener('input',covFilter);
    if(low)low.addEventListener('change',covFilter);
    [].slice.call(table.tHead.rows[0].cells).forEach(function(th,index){
      if(!th.hasAttribute('data-sort'))return;
      var asc=true;
      th.addEventListener('click',function(){
        var numeric=th.getAttribute('data-sort')==='num';
        var rows=[].slice.call(body.rows);
        rows.sort(function(a,b){
          var x=a.cells[index].getAttribute('data-v'),y=b.cells[index].getAttribute('data-v');
          var r=numeric?Number(x)-Number(y):(x<y?-1:x>y?1:0);
          return asc?r:-r;
        });
        asc=!asc;rows.forEach(function(r){body.appendChild(r);});
      });
    });
  }
})();
`;
