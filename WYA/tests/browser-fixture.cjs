// Local-only browser fixture. All names and API results are synthetic.
// Run: node tests/browser-fixture.cjs, then open the URL printed below.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const scriptPath = path.join(__dirname, '..', 'WYA-PS-Board.user.js');
const areas = [
  ['ib', 'ibd', 'Inbound Dock'], ['ib', 'rpnd', 'RPND'], ['ob', 'flow', 'Flow'],
  ['ob', 'fluid', 'Fluid'], ['ob', 'obd', 'Outbound Dock'], ['ob', 'uis', 'UIS'],
];
const aa = (user_id, employee_name, names, latest_clocked = 'in') => ({
  user_id, employee_name, latest_clocked, permission_profiles: names.map(name => ({ name })),
  photo_url: 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28"><rect width="28" height="28" rx="6" fill="#dbeafe"/><circle cx="14" cy="10" r="5" fill="#60a5fa"/><path d="M4 28v-5a10 10 0 0120 0v5" fill="#60a5fa"/></svg>'),
});
const staffing = {
  ibd: { 'UNLOAD_Lane-1': [aa('avery', 'Avery Sample', ['IB PS'])], 'PROBLEM-SOLVE_EAST': [aa('workingps', 'Working PS Sample', ['IB PS'])] },
  flow: { 'SORT_Station-1': [aa('blair', 'Blair Sample', ['OB PS']), aa('casey', 'Casey Sample', ['IB PS'])] },
  uis: { 'PROBLEM-SOLVE_EAST': [aa('donor', 'Donor Sample', ['UIS Problem Solve'])] },
};
const available = {
  rpnd: [aa('dual', 'Dual Trained Sample', ['IB PS', 'OB PS']), aa('off', 'Off Clock Sample', ['IB PS'], 'out')],
  fluid: [aa('onbreak', 'On Break Sample', ['OB PS'], 'break')],
  obd: [aa('blair', 'Blair Sample', ['IB PS']), aa('untrained', 'Untrained Sample', ['OB Loader'])],
};
const fixture = `<!doctype html><html><head><meta charset="utf-8"><title>WYA browser test · synthetic associates</title>
<style>body{font:14px system-ui;background:#f1f5f9;padding:20px;color:#1e293b}.layout{display:grid;grid-template-columns:minmax(600px,1fr) 410px;gap:20px}.setup-card{background:white;border-radius:12px;margin-bottom:20px;box-shadow:0 1px 6px #dbe1e9}.card-header{background:#f8fafc;padding:20px;display:flex;align-items:center;gap:12px;border-bottom:1px solid #e5e7eb}.card-title{font-size:16px;margin:0}.card-content{padding:16px}.header-stats{margin-left:auto;display:flex;gap:12px}.associates-list{display:flex;flex-wrap:wrap}.notice{padding:12px;margin-bottom:16px;background:#fef3c7}</style></head><body>
<div class="notice">Local browser test — synthetic associates only</div><div class="layout"><main class="sections-area"></main>
<aside class="staffing-panel"><div class="setup-card"><div class="card-header"><span>▼</span><h2 class="card-title">Available Associates</h2><span><span id="available-count">1</span> available</span></div>
<div id="available-associates-content" class="card-content"><div id="available-associates" class="associates-list"><div id="native-aa">Native IQ associate (preserved)</div></div></div></div>
<button id="native-refresh">Simulate native list refresh</button><button id="panel-refresh">Simulate full panel refresh</button></aside></div>
<script>
// Stand-in for Roster's roster manager: records which cards got native drag wiring
window.rosterManager = { makeAssociateDraggable(card) { card.dataset.nativeDrag = '1'; } };
window.GM_xmlhttpRequest = options => {
  const url = new URL(options.url);
  fetch('/__piles'+url.search+'&kind='+ (url.pathname.endsWith('/available_reports')?'list':'report'))
    .then(r=>r.text()).then(responseText=>options.onload({status:200,finalUrl:options.url,responseText}));
};
document.getElementById('native-refresh').onclick=()=>document.getElementById('available-associates').innerHTML='<div id="native-aa">Native IQ associate refreshed</div>';
document.getElementById('panel-refresh').onclick=()=>{
 document.getElementById('available-associates-content').innerHTML='<div id="available-associates" class="associates-list"><div id="native-aa">Native IQ associate after panel refresh</div></div>';
 document.getElementById('wya-available-ps-count')?.remove();
};
</script><script src="/userscript.js"></script></body></html>`;

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const send = (data, type = 'application/json', status = 200) => {
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(type === 'application/json' ? JSON.stringify(data) : data);
  };
  if (url.pathname === '/userscript.js') return send(fs.readFileSync(scriptPath, 'utf8'), 'text/javascript');
  // Stand-in for Roster's card builder module (served at the real path the userscript imports)
  if (url.pathname === '/static/app/js/roster/services/associate_card_service.js') {
    return send(`export class AssociateCardService {
  static createMinimalAssociateCard(a, type) {
    const d = document.createElement('div');
    d.className = 'new-associate-card associate-card native-fixture-card';
    d.id = a.user_id; d.draggable = true; d.dataset.employeeFName = a.employee_name; d.dataset.cardType = type;
    d.style.cssText = 'width:100px;min-height:60px;margin:4px;background:#fff;border-radius:8px;box-shadow:0 2px 6px #0002;padding:5px;font-size:12px;text-align:center';
    d.textContent = a.employee_name;
    return d;
  }
  static showAssociateInfo(a) { window.__lastInfo = a.user_id; }
}`, 'text/javascript');
  }
  if (/^\/roster\/[^/]+\/ib\/iq\/$/.test(url.pathname)) return send(fixture, 'text/html');
  if (url.pathname === '/__piles') {
    const date = url.searchParams.get('audit_date');
    if (url.searchParams.get('kind') === 'list') {
      const links = [1, 2].map(n => 'btn-success href=\\"/report?audit_date='+date+'&audit_number='+n+'&audit_shift=Nights\\"').join(' ');
      return send(links, 'text/plain');
    }
    const n = Number(url.searchParams.get('audit_number'));
    const rows = [['Inbound Dock', n * 150], ['Transfer Out Dock', n * 100], ['Sort', 300 - n * 100]];
    return send('<h3>Audit Is Complete</h3><table id="area-breakdown"><tbody>'+rows.map(([name,total])=>'<tr><td>'+name+'</td>'+[0,0,0,0,0,0,0,total,0,0].map(x=>'<td>'+x+'</td>').join('')+'</tr>').join('')+'</tbody></table>', 'text/html');
  }
  if (url.pathname.endsWith('/get_available_areas_list/')) return send(areas.map(([dept,area,label])=>({department_short_name:dept,area_name:area,area_long_name:label})));
  const layout = url.pathname.match(/^\/layout\/api\/[^/]+\/(ib|ob)\/([^/]+)\/sections_zones\/$/);
  if (layout) return send(layout[2] === 'flow' ? [] : [{ section_name:'PROBLEM-SOLVE', order:1, zones:[{zone_name:'EAST',order:1,is_available:true,minimum_capacity:1,permission_profile_name:layout[1].toUpperCase()+' PS'}] }]);
  const data = url.pathname.match(/^\/roster\/api\/([^/]+)\/(ib|ob)\/([^/]+)\/live\/(current_staffing|available_associates)\/$/);
  if (data) {
    if (data[1] === 'partial' && data[3] === 'flow') return send({ detail:'Rate limited' }, 'application/json', 429);
    return send(data[4] === 'current_staffing' ? staffing[data[3]] || {} : available[data[3]] || []);
  }
  return send({ detail:'Unexpected fixture request' }, 'application/json', 404);
}).listen(5197, '127.0.0.1', () => console.log('http://127.0.0.1:5197/roster/site1/ib/iq/'));
