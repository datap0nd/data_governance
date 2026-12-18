// Test-only shell. Actual Flows page UI, HTTP handlers and database.
if (document.readyState === 'loading') await new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, {once:true}));
for (const src of ['/static/users.js', '/static/app.js', '/static/flow_recordings.js']) await new Promise((resolve, reject) => {
    const script = document.createElement('script'); script.src = src; script.onload = resolve; script.onerror = reject; document.head.append(script);
});
currentPage = 'flows';
const load = () => Promise.all(['/api/flows', '/api/flows/catalog', '/api/flows/activity'].map(api));
async function open() {
    const [flows, catalog, activity] = await load();
    // As the real page does on every visit: it opens on Production.
    window._flowsState = {flows, catalog, activity, workers: [], runs: [], scans: [], people: [], classification: 'production', view: 'list'};
    document.querySelector('#app').innerHTML = `<div class="page-header flow-page-header"><div><h1>Flows</h1></div><button class="btn-primary" id="flow-create">Create flow</button></div><div id="flow-workspace"></div>`;
    document.querySelector('#flow-create').addEventListener('click', () => _flowShowView('source-picker'));
    _flowShowView('list');
}
window.navigate = async page => { if (page === 'flows') await open(); };
window.toast = message => { document.querySelector('#fixture-toast').textContent = message; };
await open();
document.body.dataset.ready = 'true';
