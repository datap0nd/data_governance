// The Flows page keeps what it shows in step with the server without a page reload:
// HTML Reports lines save behind the control, an added report is one line, Run history
// follows the runs, and the Flows list picks up what changed elsewhere.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../app/static/app.js', import.meta.url), 'utf8');
const slice = (from, to) => {
    const start = source.indexOf(from), end = source.indexOf(to, start);
    assert.ok(start >= 0 && end > start, `${from} … ${to}`);
    return source.slice(start, end);
};
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'}[char]));
const same = (actual, expected, message) => assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, message);
const settle = async () => { for (let turn = 0; turn < 8; turn++) await Promise.resolve(); };

// Requests and timers are held until the test lets them go.
const requests = [], timers = [], says = [], redraws = [], shown = [], toasts = [];
const request = (method, url, body) => new Promise((resolve, reject) => requests.push({method, url, body, resolve, reject}));
const take = (method, url) => {
    const index = requests.findIndex(item => item.method === method && item.url === url);
    assert.ok(index >= 0, `${method} ${url} was asked for; pending: ${requests.map(item => `${item.method} ${item.url}`).join(', ') || 'none'}`);
    return requests.splice(index, 1)[0];
};
const fire = delay => {
    const index = timers.findIndex(timer => timer && timer.delay === delay);
    assert.ok(index >= 0, `a ${delay} ms timer is waiting; waiting: ${timers.filter(Boolean).map(timer => timer.delay).join(', ') || 'none'}`);
    const timer = timers[index];
    timers[index] = null;
    timer.fn();
};
const waiting = () => timers.filter(Boolean).map(timer => timer.delay);

const elements = {};
const context = {
    window: {_currentUser: {person_id: 1, is_host: true}}, currentPage: 'flows', esc, URLSearchParams,
    document: {
        hidden: false, activeElement: null,
        getElementById: id => elements[id] || null,
        querySelector: () => null, querySelectorAll: () => [],
    },
    setTimeout: (fn, delay) => timers.push({fn, delay}),
    clearTimeout: id => { if (id) timers[id - 1] = null; },
    api: url => request('GET', url),
    apiPut: (url, body) => request('PUT', url, body),
    toast: text => toasts.push(text),
    _FLOW_WEEKDAYS: ['monday', 'tuesday', 'wednesday'],
    _flowStatusBadge: status => `<b>${status}</b>`,
    timeAgo: () => 'just now',
    _flowRowProgressHtml: () => '', _flowPatchRowProgress: () => {},
    _flowDuration: ms => `${ms} ms`, _flowTimingSummary: () => '', _flowEmailStatusText: () => '',
    _isHostPc: () => true, _flowCanEdit: () => true,
    _bindFlowWorkspace: () => {},
    _flowShowView: view => shown.push(view),
    _flowListHtml: flows => JSON.stringify(flows.map(flow => [flow.id, flow.name, flow.enabled, flow.schedule_type])),
};
vm.createContext(context);
vm.runInContext([
    slice('function actionTypeBadge(', 'function _queryHistoryEndpointForAction('),
    slice('function _flowScheduleWaitText(', 'function _flowRowModel('),
    slice('// --- HTML report refresh Flows', 'function _flowBuilderHtml('),
    slice('function _flowRunsHtml(runs)', 'async function renderFlows()'),
    slice("// True while redrawing the list would take", '// Scheduled days count from'),
].join('\n'), context);

const report = (id, extra = {}) => ({
    id, name: `report_${id}`, owner_person_id: 1, schedule_type: 'daily', schedule_time: '08:00', schedule_days: [],
    html_report: {report_key: `report_${id}`, repository_url: `https://github.example.com/team/report_${id}`}, ...extra,
});

// --- A line shows the choice at once, with "Saving…" -----------------------------
const cell = context._flowHtmlRefreshCell(report(4), [], {when: 'weekly', days: ['tuesday'], time: '09:30', saving: true}, true);
assert.match(cell, /<option value="weekly" selected>/);
assert.match(cell, /value="monday" {2}>mon/, 'Only the day that was ticked is ticked');
assert.match(cell, /data-flow-focus="html-day-4-tuesday" value="tuesday" checked/);
assert.match(cell, /class="flow-html-time"[^>]*value="09:30"/);
assert.match(cell, /id="flow-html-saved-4" role="status">Saving…<\/small>/);
assert.match(context._flowHtmlRefreshCell(report(4), [], null, true), /id="flow-html-saved-4" role="status"><\/small>/);
const view = {database: 'analytics', schema: 'public', name: 'mv_sales', key: 'analytics|public|mv_sales'};
assert.match(context._flowHtmlRefreshCell(report(4), [view], {when: 'view', view}, true), /<option value="analytics\|public\|mv_sales" selected>/,
    'The view just chosen is shown while it is being saved');
assert.match(context._flowHtmlRefreshCell(report(4), [view], {when: 'view'}, true), /<option value="analytics\|public\|mv_sales" >/,
    'Nothing is preselected before a view is chosen');

// --- A report is one line, whatever the list holds ---------------------------------
const twice = {flows: [report(4), report(4), report(5)], people: [], htmlPending: new Map()};
assert.equal(context._flowHtmlRowsHtml(twice).match(/<tr data-flow-id="4"/g).length, 1);
assert.equal(context._flowHtmlRowsHtml(twice).match(/<tr data-flow-id=/g).length, 2);
const blockedReport = report(4, {schedule_wait_reason: 'Output in use by <Finance> & QA'});
const blockedRow = context._flowHtmlRowsHtml({flows: [blockedReport]});
assert.match(blockedRow, /flow-html-refresh[\s\S]*Waiting · Output in use by &lt;Finance&gt; &amp; QA<\/div><\/td>/);
assert.doesNotMatch(blockedRow, /<Finance>/);
assert.match(context.actionTypeBadge('flow_waiting'), /badge-yellow">Flow Waiting<\/span>/);
assert.match(source, /state\.flows = \[\.\.\.state\.flows\.filter\(item => item\.id !== flow\.id\), flow\];/,
    'An added report replaces a line the poll already brought in; it is never appended');
assert.doesNotMatch(source, /state\.flows\.push\(/);

// --- Saving: one request at a time, newest choice last, applied by id ------------
context._flowHtmlRedraw = (...args) => { redraws.push(args); return false; };
context._flowHtmlSay = (text, level) => says.push([text, level]);
let state = context.window._flowsState = {view: 'html', flows: [report(4)], people: [], htmlPending: new Map()};
context._flowHtmlSave(state.flows[0], {when: 'weekly'});
assert.equal(state.htmlPending.get(4).saving, true);
context._flowHtmlSave(state.flows[0], {when: 'weekly', days: ['tuesday']});
context._flowHtmlSave(state.flows[0], {when: 'weekly', days: ['tuesday', 'wednesday']});
assert.equal(requests.length, 1, 'Later changes wait for the first save to answer');
same([requests[0].body.schedule_type, requests[0].body.schedule_days], ['weekly', ['monday']]);
// The poll replaces the list while the save is on its way.
state.flows = [report(4)];
take('PUT', '/api/flows/4').resolve(report(4, {schedule_type: 'weekly', schedule_days: ['monday']}));
await settle();
assert.equal(state.flows[0].schedule_type, 'weekly', 'The answer lands on the list as it is now');
assert.equal(redraws.length, 0, 'No redraw between two saves of the same line');
assert.equal(requests.length, 0);
fire(0);
const second = take('PUT', '/api/flows/4');
same(second.body.schedule_days, ['tuesday', 'wednesday'], 'One more request carries every later change');
assert.equal(requests.length, 0);
second.resolve(report(4, {schedule_type: 'weekly', schedule_days: ['tuesday', 'wednesday']}));
await settle();
same(redraws, [[4, true]], 'The line is redrawn when the last save has answered');
assert.equal(state.htmlPending.has(4), false);
assert.equal(state.htmlEdits, 2);

// --- A fresh state for the remaining save cases -----------------------------------
timers.length = 0; requests.length = 0; redraws.length = 0;
state = context.window._flowsState = {view: 'html', flows: [report(4), report(5)], people: [], htmlPending: new Map()};
context._flowHtmlSave(state.flows[0], {when: 'manual'});
take('PUT', '/api/flows/4').resolve(report(4, {schedule_type: 'manual', schedule_time: null}));
await settle();
same(redraws, [[4, true]], 'A finished save redraws without taking the control in use');
assert.equal(state.htmlPending.has(4), false);
assert.equal(state.htmlEdits, 1);

// A time is typed one part at a time: one save, after a pause.
context._flowHtmlSave(state.flows[1], {time: '09:01'}, 700);
context._flowHtmlSave(state.flows[1], {time: '09:15'}, 700);
context._flowHtmlSave(state.flows[1], {time: '09:30'}, 700);
assert.equal(requests.length, 0);
same(waiting(), [700]);
fire(700);
assert.equal(take('PUT', '/api/flows/5').body.schedule_time, '09:30');
assert.equal(requests.length, 0);
timers.length = 0;

// A refused save says so and the line goes back to what the server holds.
redraws.length = 0;
state = context.window._flowsState = {view: 'html', flows: [report(4)], people: [], htmlPending: new Map()};
context._flowHtmlSave(state.flows[0], {when: 'weekly'});
take('PUT', '/api/flows/4').reject(new Error('Another Flow process is using this flow'));
await settle();
same(says, [['report_4 not saved: Another Flow process is using this flow', 'failure']]);
assert.equal(state.htmlPending.has(4), false);
assert.equal(state.flows[0].schedule_type, 'daily');
same(redraws, [[]]);

// "After a view refreshes" with no view chosen is never sent.
state.htmlPending.set(4, {when: 'view'});
state.htmlSaves.get(4).inFlight = false;
await context._flowHtmlSend(state, 4);
assert.equal(requests.length, 0);
state.htmlPending.clear();

// --- The poll never puts back a list that is older than a save -------------------
elements['flow-html-rows'] = {contains: () => false};
context._flowHtmlPatchLive = () => false;
redraws.length = 0; timers.length = 0;
const activity = {active_runs: [], latest_runs: [{id: 1, flow_id: 4, status: 'succeeded'}], workers: {online: 1}};
state = context.window._flowsState = {view: 'html', flows: [report(4, {schedule_type: 'weekly'})], people: [], htmlPending: new Map()};
context._flowHtmlPoll();
context._flowHtmlPoll();
assert.equal(requests.length, 1, 'Run, Stop and the timer share one request');
take('GET', '/api/flows/activity').resolve(activity);
await settle();
state.htmlEdits = 1;                                       // a save finished while the list was on its way
take('GET', '/api/flows').resolve([report(4)]);            // asked before the save: still says daily
await settle();
assert.equal(state.flows[0].schedule_type, 'weekly', 'An older list is dropped');
assert.equal(state.htmlSignature, undefined, 'and asked for again on the next round');
same(redraws, []);
same(waiting(), [0], 'The second call runs straight after the first');
fire(0);
take('GET', '/api/flows/activity').resolve(activity);
await settle();
take('GET', '/api/flows').resolve([report(4, {schedule_type: 'weekly'}), report(5)]);
await settle();
assert.equal(state.flows.length, 2);
same(redraws, [[null, true]]);
same(waiting(), [5000]);
// No run starts or ends while a refresh waits. Only the note changes, leaving
// the schedule control in use and both saved and pending edits alone.
const waitNote = elements['flow-wait-4'] = {textContent: ''};
const changes = {time: '09:45'};
state.htmlPending.set(4, changes);
for (const reason of ['Output in use by <Finance>', 'Output in use by QA', null]) {
    fire(5000);
    take('GET', '/api/flows/activity').resolve({...activity,
        latest_runs: [{...activity.latest_runs[0], schedule_wait_reason: reason}]});
    await settle();
    assert.equal(waitNote.textContent, reason ? `Waiting · ${reason}` : '');
    assert.equal(state.flows[0].schedule_wait_reason, reason);
    assert.equal(state.htmlPending.get(4), changes);
    assert.equal(requests.length, 0);
    same(redraws, [[null, true]]);
}
delete elements['flow-wait-4'];
// A hidden tab asks for nothing.
context.document.hidden = true;
fire(5000);
assert.equal(requests.length, 0);
same(waiting(), []);
context.document.hidden = false;
delete elements['flow-html-rows'];

// --- Run history -------------------------------------------------------------------
const run = (id, extra = {}) => ({id, flow_id: 4, flow_name: 'report_4', status: 'succeeded', created_at: '2026-12-14T06:00:00', artifacts: [], ...extra});
state = context.window._flowsState = {view: 'runs', flows: [report(4)], runs: [], runFilter: {}};
assert.match(context._flowRunsHtml([]), /<select id="flow-runs-status">[\s\S]*<div id="flow-runs-table"><div class="flow-inline-empty">No runs match these filters\.<\/div><\/div>$/);
const table = elements['flow-runs-table'] = {innerHTML: '', contains: () => false};

// Opening the view asks again, and only the newest answer is drawn.
context._flowLoadRuns();
state.runFilter = {flowId: 4, status: ''};
context._flowLoadRuns();
same(requests.map(item => item.url), ['/api/flows/runs?limit=100', '/api/flows/runs?limit=100&flow_id=4']);
take('GET', '/api/flows/runs?limit=100&flow_id=4').resolve([run(2, {status: 'queued'})]);
await settle();
take('GET', '/api/flows/runs?limit=100').resolve([run(1)]);
await settle();
same(state.runs.map(item => item.id), [2], 'An older answer never replaces a newer one');
assert.match(table.innerHTML, /#2<small>/);
assert.equal(state.runsAsked, 0);
// The same runs are not drawn twice: a button is not swapped under the pointer.
table.innerHTML = 'untouched';
context._flowDrawRuns(state);
assert.equal(table.innerHTML, 'untouched');

// While it is open, the activity snapshot moves the runs on screen...
const moving = {active_runs: [{id: 2, flow_id: 4, status: 'running', live: {stage: 'Pull repository'}, progress: {message: 'Pulling'}, started_at: '2026-12-14T06:00:05'}],
    latest_runs: [{id: 2, flow_id: 4, status: 'running'}]};
const signatureOf = snapshot => JSON.stringify([snapshot.active_runs.map(item => [item.id, item.status]), snapshot.latest_runs.map(item => [item.id, item.status])]);
state.runsSignature = signatureOf(moving);
timers.length = 0;
context._flowRunsPoll();
take('GET', '/api/flows/activity').resolve(moving);
await settle();
assert.equal(requests.length, 0, 'No run list is asked for while nothing started or ended');
same([state.runs[0].status, state.runs[0].progress.message], ['running', 'Pulling']);
assert.match(table.innerHTML, /<b>running<\/b>[\s\S]*Pulling/);
same(waiting(), [5000]);
// ...and a run that ended, or a new one, brings the list again.
fire(5000);
const ended = {active_runs: [], latest_runs: [{id: 3, flow_id: 4, status: 'queued'}]};
take('GET', '/api/flows/activity').resolve(ended);
await settle();
take('GET', '/api/flows/runs?limit=100&flow_id=4').resolve([run(3, {status: 'queued'}), run(2)]);
await settle();
same(state.runs.map(item => [item.id, item.status]), [[3, 'queued'], [2, 'succeeded']]);
assert.equal(state.runsSignature, signatureOf(ended));
// Leaving the view stops it.
state.view = 'list';
fire(5000);
assert.equal(requests.length, 0);
same(waiting(), []);

// Every page opened with "Show more" is asked for again: a run on an older page may have ended.
state = context.window._flowsState = {view: 'runs', flows: [], runFilter: {}, runsPageFull: true,
    runs: Array.from({length: 200}, (_, index) => run(300 - index, {status: index === 150 ? 'running' : 'succeeded'}))};
assert.equal(state.runs[150].id, 150);
const refreshed = context._flowRefreshRuns(state);
take('GET', '/api/flows/runs?limit=100').resolve(Array.from({length: 100}, (_, index) => run(301 - index)));
await settle();
assert.equal(state.runs.length, 200, 'Nothing is drawn until every page on screen has answered');
take('GET', '/api/flows/runs?limit=100&before_id=202').resolve(Array.from({length: 100}, (_, index) => run(201 - index, {status: index === 51 ? 'failed' : 'succeeded'})));
assert.equal(await refreshed, true);
assert.equal(requests.length, 0, 'Two pages were on screen: two requests');
same([state.runs.length, state.runs[0].id, state.runs[100].id, state.runs[199].id], [200, 301, 201, 102]);
assert.equal(new Set(state.runs.map(item => item.id)).size, 200);
same(state.runs.filter(item => item.id === 150).map(item => item.status), ['failed'], 'The run that ended on the older page shows its result');
assert.equal(state.runsPageFull, true);
// A last page that is not full ends the list.
state.runs = Array.from({length: 130}, (_, index) => run(130 - index));
const shorter = context._flowRefreshRuns(state);
take('GET', '/api/flows/runs?limit=100').resolve(Array.from({length: 100}, (_, index) => run(131 - index)));
await settle();
take('GET', '/api/flows/runs?limit=100&before_id=32').resolve(Array.from({length: 31}, (_, index) => run(31 - index)));
assert.equal(await shorter, true);
same([state.runs.length, state.runsPageFull], [131, false]);
delete elements['flow-runs-table'];

// Resume and Retry view refresh stay on Run history instead of going back to the list.
assert.doesNotMatch(source, /flow-resume"\)\.forEach\([^\n]*navigate\("flows"\)/);
assert.doesNotMatch(source, /flow-retry-views"\)\.forEach\([^\n]*navigate\("flows"\)/);
assert.match(source, /if \(view === "runs"\) _flowOpenRuns\(\);/, 'The tab asks for the runs each time it opens');

// --- The Flows list follows what changed elsewhere -------------------------------
const workspace = elements['flow-workspace'] = {querySelector: () => null, contains: () => false};
const flowA = {id: 1, name: 'A', enabled: true, schedule_type: 'daily', last_status: 'running', last_run_at: 'now'};
state = context.window._flowsState = {view: 'list', flows: [flowA], workers: [], catalog: {}, runs: []};
const snapshot = (rows) => ({latest_runs: rows, active_runs: []});
context._flowFollowFlows(state, {status: 'no runs listed'});
context._flowFollowFlows(state, snapshot([{flow_id: 1, flow_name: 'A', id: 9, status: 'running'}]));
assert.equal(requests.length, 0, 'The first snapshot is the page as it was loaded');
context._flowFollowFlows(state, snapshot([{flow_id: 1, flow_name: 'A', id: 9, status: 'running', progress: {message: 'moving'}}]));
assert.equal(requests.length, 0, 'A run that is only moving asks for nothing');
// The run ends and, meanwhile, someone renamed the Flow and added another.
const afterRun = snapshot([{flow_id: 1, flow_name: 'A renamed', id: 9, status: 'succeeded'}, {flow_id: 2, flow_name: 'B', id: null, status: null}]);
context._flowFollowFlows(state, afterRun);
context._flowFollowFlows(state, afterRun);
assert.equal(requests.length, 1, 'One reload at a time');
take('GET', '/api/flows').resolve([{id: 1, name: 'A renamed', enabled: false, schedule_type: 'weekly', last_status: 'succeeded', last_run_at: 'server'}, {id: 2, name: 'B', enabled: true, schedule_type: 'manual'}]);
await settle();
assert.equal(state.flows[0], flowA, 'A Flow keeps its object: handlers that hold it stay valid');
same([flowA.name, flowA.enabled, flowA.schedule_type], ['A renamed', false, 'weekly']);
same([flowA.last_status, flowA.last_run_at], ['running', 'now'], 'Run fields belong to the activity snapshot');
assert.equal(state.flows.length, 2);
same(shown, ['list'], 'The list is redrawn once, because it reads differently');
// Nothing visible changed: no redraw.
const quiet = snapshot([{flow_id: 1, flow_name: 'A renamed', id: 10, status: 'failed'}, {flow_id: 2, flow_name: 'B', id: null, status: null}]);
context._flowFollowFlows(state, quiet);
take('GET', '/api/flows').resolve([{id: 1, name: 'A renamed', enabled: false, schedule_type: 'weekly'}, {id: 2, name: 'B', enabled: true, schedule_type: 'manual'}]);
await settle();
same(shown, ['list']);
// A dropdown in use is never redrawn under the person; the redraw happens when it is free.
context.document.activeElement = {tagName: 'SELECT'};
workspace.contains = () => true;
const deleted = snapshot([{flow_id: 1, flow_name: 'A renamed', id: 10, status: 'failed'}]);
context._flowFollowFlows(state, deleted);
take('GET', '/api/flows').resolve([{id: 1, name: 'A renamed', enabled: false, schedule_type: 'weekly'}]);
await settle();
assert.equal(state.flows.length, 1, 'The state is current');
same(shown, ['list'], 'but the list waits');
assert.equal(context._flowListInUse(), true);
context._flowFollowFlows(state, deleted);
same(shown, ['list']);
context.document.activeElement = null;
workspace.contains = () => false;
context._flowFollowFlows(state, deleted);
same(shown, ['list', 'list']);
workspace.querySelector = selector => selector === 'details.flow-row-menu[open]' ? {} : null;
assert.equal(context._flowListInUse(), true, 'An open More menu counts as in use');
workspace.querySelector = () => null;
context.document.querySelector = selector => selector === '.task-modal-overlay' ? {} : null;
assert.equal(context._flowListInUse(), true, 'So does an open dialog');
context.document.querySelector = () => null;

// A change being saved from this page is never overwritten by an older list.
const added = snapshot([{flow_id: 1, flow_name: 'A renamed', id: 10, status: 'failed'}, {flow_id: 3, flow_name: 'C', id: null, status: null}]);
context._flowFollowFlows(state, added);
const write = context._flowWrite(state, async () => 'saved');
assert.equal(state.flowWrites, 1);
assert.equal(await write, 'saved');
same([state.flowWrites, state.flowEdits], [0, 1]);
take('GET', '/api/flows').resolve([{id: 1, name: 'older answer', enabled: true, schedule_type: 'daily'}, {id: 3, name: 'C'}]);
await settle();
assert.equal(state.flows.length, 1);
assert.equal(flowA.name, 'A renamed', 'The list asked for before the save answered is dropped');
state.flowWrites = 1;
context._flowFollowFlows(state, added);
assert.equal(requests.length, 0, 'and none is asked for while a save is on its way');
state.flowWrites = 0;
context._flowFollowFlows(state, added);
assert.equal(requests.length, 1, 'It is asked for again afterwards');
requests.length = 0;
await assert.rejects(context._flowWrite(state, async () => { throw new Error('refused'); }), /refused/);
same([state.flowWrites, state.flowEdits], [0, 2], 'A refused save is counted out too');

// The three list controls that change a Flow in place go through that guard.
for (const call of ['apiPatch(`/api/flows/${flow.id}`, { [field]: value })', 'apiPatch(`/api/flows/${flow.id}`, {classification})', 'apiPatch(`/api/flows/${input.dataset.id}/enabled`, { enabled })']) {
    assert.ok(source.includes(`_flowWrite(state, () => ${call})`), call);
}

// A refused pause keeps the wait. A saved pause clears it immediately and
// invalidates an older poll that could otherwise bring it back.
const toggle = {dataset: {id: '1'}, checked: false};
flowA.enabled = true;
flowA.schedule_wait_reason = 'Output in use';
const notice = elements['flow-wait-1'] = {textContent: 'Waiting · Output in use'};
let refreshes = 0;
context.document.querySelectorAll = selector => selector === '.flow-enabled-switch' ? [toggle] : [];
context.apiPatch = (url, body) => request('PATCH', url, body);
context._flowRefreshActivity = () => refreshes++;
vm.runInContext('const state = window._flowsState;\n' +
    slice('document.querySelectorAll(".flow-enabled-switch").forEach', 'document.querySelectorAll(".flow-run").forEach'), context);
const refused = toggle.onchange();
take('PATCH', '/api/flows/1/enabled').reject(new Error('Locked'));
await refused;
assert.equal(toggle.checked, true);
assert.equal(notice.textContent, 'Waiting · Output in use');
assert.equal(refreshes, 0);
toggle.checked = false;
const paused = toggle.onchange();
take('PATCH', '/api/flows/1/enabled').resolve({id: 1, enabled: false, schedule_wait_reason: null});
await paused;
assert.equal(toggle.disabled, false);
assert.equal(notice.textContent, '');
assert.equal(refreshes, 1);

console.log('Flows live state checks passed');
