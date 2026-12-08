// HTML report refresh Flows: the run log's stage table and the HTML Reports tab.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'}[char]));

// --- Run log -------------------------------------------------------------------
const logSource = fs.readFileSync(new URL('../app/static/flow_run_log.js', import.meta.url), 'utf8');
const logContext = {location: {pathname: '/flow-runs/7'}, document: {getElementById: () => null}};
vm.createContext(logContext);
vm.runInContext(logSource.slice(0, logSource.indexOf('function render(run)')), logContext);
const section = (report, run, now) => logContext.htmlReportSection(report, run, now);

assert.equal(section(null, {status: 'succeeded'}), '', 'A run that is not an HTML report refresh has no section');

const now = Date.parse('2026-11-17T08:05:00Z');
const running = section({
    report_key: 'smp_trade_in_value_html', publishes: true, notices: [],
    site_url: 'https://pages.example.com/smp/', repository_url: 'https://github.example.com/team/smp',
    stages: [
        {name: 'Extract <b>meto</b>', status: 'succeeded', started_at: '2026-11-17T08:00:00.000', finished_at: '2026-11-17T08:00:42.000', duration_seconds: 42.4},
        {name: 'Validate data', status: 'running', started_at: '2026-11-17T08:01:00.000', finished_at: null, duration_seconds: null},
    ],
    total_seconds: null,
}, {status: 'running', started_at: '2026-11-17T08:00:00'}, now);
assert.doesNotMatch(running, /Dry run|Live ·/, 'A refresh has no publishing mode any more');
assert.match(running, /Extract &lt;b&gt;meto&lt;\/b&gt;/, 'Stage names are untrusted and escaped');
assert.match(running, /42s/);
assert.match(running, /4m 0s so far/, 'A running stage counts from its start');
assert.match(running, /Total duration: <strong class="flow-log-number">5m 0s<\/strong> so far/);
assert.match(running, /Result: <strong>running<\/strong>, from the script's exit code/);
assert.match(running, /href="https:\/\/pages\.example\.com\/smp\/"[^>]*>Published site/);

const stopped = section({
    report_key: 'r', publishes: false, total_seconds: 90,
    notices: [{level: 'failure', text: 'Every reported stage succeeded, but the script was stopped. The run is not a success.'}],
    stages: [{name: 'Publish', status: 'incomplete', started_at: '2026-11-17T08:00:30.000', finished_at: '2026-11-17T08:01:30', duration_seconds: null, start_inferred: true}],
}, {status: 'cancelled'}, now);
assert.match(stopped, /Dry run · nothing is published/, 'A run kept from the earlier controller design');
assert.match(stopped, /Did not finish/);
assert.match(stopped, /1m 0s</, 'An incomplete stage runs until the run ended');
assert.match(stopped, /from its duration/);
assert.match(stopped, /flow-log-notice failure/);
assert.doesNotMatch(stopped, /so far/);

const silent = section({report_key: 'r', publishes: true, stages: [], notices: [], total_seconds: 3}, {status: 'failed'}, now);
assert.match(silent, /No stages were reported\./);

// --- The HTML Reports tab -------------------------------------------------------
const appSource = fs.readFileSync(new URL('../app/static/app.js', import.meta.url), 'utf8');
const start = appSource.indexOf('// --- HTML report refresh Flows');
const end = appSource.indexOf('function _flowBuilderHtml(', start);
assert.ok(start > 0 && end > start, 'The HTML report block precedes the builder router');
const groupStart = appSource.indexOf('// HTML report refresh Flows in the list');
const groupEnd = appSource.indexOf('function _flowRowModel(', groupStart);
// Values built inside the vm belong to another realm: compare them as JSON.
const same = (actual, expected) => assert.equal(JSON.stringify(actual), JSON.stringify(expected));
const ana = {id: 1, name: 'Ana Costa', github_token_set: true};
const omar = {id: 2, name: 'Omar <Haddad>', github_token_set: false};
const appContext = {
    window: {_currentUser: {person_id: 1, is_host: false}},
    esc,
    _FLOW_WEEKDAYS: ['monday', 'tuesday'],
    _flowTriggersHtml: () => '',
    _flowStatusBadge: status => `<span class="badge">${status}</span>`,
    timeAgo: () => '5m ago',
    _flowRowProgressHtml: run => `<progress data-worker="${run.progress?.runners?.[0]?.id || ''}">${run.live?.stage || ''}</progress>`,
};
appContext._isHostPc = () => appContext.window._currentUser.is_host !== false;
appContext._flowCanEdit = flow => appContext._isHostPc() || flow.owner_person_id === appContext.window._currentUser.person_id;
vm.createContext(appContext);
vm.runInContext(`${appSource.slice(start, end)}\n${appSource.slice(groupStart, groupEnd)}`, appContext);

assert.equal(appContext._flowHtmlRepositoryName('https://github.example.com/team/smp_sales_html.git'), 'smp_sales_html');
assert.equal(appContext._flowHtmlRepositoryName('https://github.example.com/team/smp_sales_html/'), 'smp_sales_html');
assert.equal(appContext._flowHtmlRepositoryName('https://github.example.com/team/two%20words'), '');
assert.equal(appContext._flowHtmlRepositoryName('not a link'), '');
assert.equal(appContext._flowSourceGroup({source_type: 'python', html_report: {}}), 'HTML');
assert.equal(appContext._flowSourceGroup({source_type: 'python'}), 'Python');

// Who may add a report: a chosen person with a saved GitHub token.
assert.equal(appContext._flowHtmlAddBlocker({person_id: 1}, [ana, omar]), '');
assert.match(appContext._flowHtmlAddBlocker({person_id: 2}, [ana, omar]), /Save your GitHub token in Users first/);
assert.match(appContext._flowHtmlAddBlocker(null, [ana, omar]), /Choose your name in Metronome first/);

// The line's payload is the whole Flow; the browser never sends a script or a command.
const view = {database: 'analytics', schema: 'public', name: 'mv_sales'};
const saved = {
    id: 4, name: 'sales_html', owner_person_id: 1, schedule_type: 'daily', schedule_time: '06:30', schedule_days: [],
    python_timeout_minutes: 45, last_status: 'failed', last_run_at: '2026-11-17T08:00:00', last_error: 'exit <1>',
    html_report: {report_key: 'sales_html', repository_url: 'https://github.example.com/team/x"onmouseover="y', site_url: '', after_view: null},
};
const plain = appContext._flowHtmlPayload(saved);
same([plain.schedule_type, plain.schedule_time, plain.python_timeout_minutes, plain.enabled], ['daily', '06:30', 45, true]);
same([plain.python_scripts, plain.python_script_arguments, plain.python_interpreter], [[], [], null]);
assert.equal(plain.html_report.after_view, null);
const weekly = appContext._flowHtmlPayload(saved, {when: 'weekly', days: ['tuesday']});
same([weekly.schedule_type, weekly.schedule_days, weekly.schedule_time], ['weekly', ['tuesday'], '06:30']);
const afterView = appContext._flowHtmlPayload(saved, {when: 'view', view});
same([afterView.schedule_type, afterView.schedule_time, afterView.additional_triggers], ['manual', null, []]);
same(afterView.html_report.after_view, view);
const manual = appContext._flowHtmlPayload({...saved, schedule_type: 'manual', html_report: {...saved.html_report, after_view: view}}, {when: 'manual'});
assert.equal(manual.html_report.after_view, null, 'Manual only drops the view trigger');
assert.equal(appContext._flowHtmlWhen({schedule_type: 'manual', html_report: {after_view: view}}), 'view');
assert.equal(appContext._flowHtmlWhen({schedule_type: 'manual', html_report: {}}), 'manual');

// A monthly schedule saved before the tab existed is shown and kept, never called manual.
const monthly = {id: 9, name: 'legacy_monthly', schedule_type: 'monthly', schedule_time: '07:15', schedule_day: 12,
    additional_triggers: [{schedule_type: 'daily', schedule_time: '18:00'}], html_report: {report_key: 'legacy_monthly', repository_url: 'https://github.example.com/team/legacy_monthly'}};
assert.equal(appContext._flowHtmlWhen(monthly), 'monthly');
const monthlyCell = appContext._flowHtmlRefreshCell(monthly, [], null, true);
assert.match(monthlyCell, /<option value="monthly" selected>Monthly, day 12<\/option>/);
assert.match(monthlyCell, /Plus 1 more saved time/);
assert.doesNotMatch(appContext._flowHtmlRefreshCell({...monthly, schedule_type: 'daily', additional_triggers: []}, [], null, true), /Monthly|more saved/);
const keptMonthly = appContext._flowHtmlPayload(monthly, {time: '09:00'});
assert.equal(JSON.stringify([keptMonthly.schedule_type, keptMonthly.schedule_time, keptMonthly.schedule_day, keptMonthly.additional_triggers.length]), JSON.stringify(['monthly', '09:00', 12, 1]));
const leftMonthly = appContext._flowHtmlPayload(monthly, {when: 'daily'});
assert.equal(JSON.stringify([leftMonthly.schedule_type, leftMonthly.schedule_day, leftMonthly.additional_triggers.length]), JSON.stringify(['daily', null, 0]));

// A refresh skipped after a successful run still shows its reason on the line.
assert.match(appContext._flowHtmlLastHtml({last_status: 'succeeded', last_run_at: '2026-11-17T08:00:00', last_error: 'The scheduled run was skipped: no token'}, null), /The scheduled run was skipped: no token/);
assert.doesNotMatch(appContext._flowHtmlLastHtml({last_status: 'succeeded', last_run_at: '2026-11-17T08:00:00', last_error: null}, null), /flow-error/);

const state = {
    people: [ana, omar], htmlReports: {script_name: 'build <report>.py'},
    htmlViews: [{...view, key: 'analytics|public|mv_sales'}],
    runs: [{id: 9, flow_id: 5, status: 'running'}],
    flows: [
        saved,
        {id: 5, name: 'stock_html', owner_person_id: 2, schedule_type: 'manual', schedule_days: [],
         html_report: {report_key: 'stock_html', repository_url: 'https://github.example.com/team/stock_html', after_view: view}},
        {id: 6, name: 'legacy_report', owner_person_id: null, schedule_type: 'manual',
         html_report: {report_key: 'legacy_report', repository_url: '', damaged: true}},
        {id: 7, name: 'A plain Flow', source_type: 'python'},
    ],
};
const tab = appContext._flowHtmlReportsHtml(state);
assert.match(tab, /id="flow-html-add-link"/);
assert.match(tab, /runs <code>build &lt;report&gt;\.py<\/code> from its top folder/);
assert.doesNotMatch(tab, /A plain Flow/, 'Only HTML reports are listed');
assert.doesNotMatch(tab, /dry run|Test<\/button>|controller/i, 'No dry run, Test button or controller');
assert.match(tab, /x&quot;onmouseover=&quot;y/, 'Links are untrusted and escaped');
assert.match(tab, /exit &lt;1&gt;/, 'The last error is escaped');
const row = id => tab.slice(tab.indexOf(`<tr data-flow-id="${id}">`), tab.indexOf('</tr>', tab.indexOf(`<tr data-flow-id="${id}">`)));
// Ana's own report: editable, daily with its time, and runnable.
assert.match(row(4), /<option value="daily" selected>/);
assert.match(row(4), /class="flow-html-time" data-id="4"[^>]*value="06:30"/);
assert.match(row(4), /GitHub token saved/);
assert.match(row(4), /class="btn-sm btn-outline flow-html-run" data-id="4"[^>]*>Run</);
assert.doesNotMatch(row(4), /flow-html-run[^>]*disabled/);
assert.match(row(4), /flow-delete/);
// Omar's report: he has no token, it is running, and Ana cannot change it.
assert.match(row(5), /Omar &lt;Haddad&gt;/);
assert.match(row(5), /No GitHub token: cannot run/);
assert.match(row(5), /<option value="view" selected>/);
assert.match(row(5), /<select class="flow-html-view"[^>]*disabled>/);
assert.match(row(5), /<option value="analytics\|public\|mv_sales" selected>public\.mv_sales</);
assert.match(row(5), /flow-stop/);
assert.match(row(5), /Only Omar &lt;Haddad&gt; or the host PC can change this line\./);
assert.doesNotMatch(row(5), /flow-delete|flow-html-run/);
// A line kept from the removed controller: it cannot run and offers only removal.
assert.match(row(6), /No repository link\. Remove this line and add the report again\./);
assert.match(row(6), /flow-html-run[^>]*disabled/);
assert.doesNotMatch(row(6), /flow-html-when/);

// Choosing "After a view refreshes" shows the list before anything is saved.
state.htmlPending = new Map([[4, {when: 'view'}]]);
const choosing = appContext._flowHtmlRowsHtml(state);
assert.match(choosing, /<select class="flow-html-view" data-id="4"[^>]*><option value="">Choose a view…<\/option><option value="analytics\|public\|mv_sales" >/);
state.htmlPending.clear();

// A person without a token is told before they paste anything; the host PC gets the Settings link.
appContext.window._currentUser = {person_id: 2, is_host: false};
assert.match(appContext._flowHtmlReportsHtml(state), /flow-html-message attention[^>]*>Save your GitHub token in Users first/);
appContext.window._currentUser = {person_id: 1, is_host: true};
assert.match(appContext._flowHtmlReportsHtml(state), /<a href="#settings\/flows">Settings &gt; Flows &gt; HTML reports<\/a>/);
assert.match(appContext._flowHtmlReportsHtml({...state, flows: []}), /No HTML reports yet\. Paste a repository link above/);

// The page offers the tab, and Create flow's card opens it instead of a builder.
assert.match(appSource, /id="flow-tab-html"[^>]*data-flow-view="html">HTML Reports</);
assert.match(appSource, /\$\("#flow-source-html"\)\?\.addEventListener\("click", \(\) => _flowShowView\("html"\)\)/);
assert.doesNotMatch(appSource, /dry_run=true|_flowHtmlReportBuilderHtml|flow-html-controller/);

// --- Live refreshes at the top of the tab ---------------------------------------
const liveState = {
    flows: [{id: 7, name: 'sales_daily_html', html_report: {report_key: 'sales_daily_html'}}, {id: 8, name: 'stock_html', html_report: {report_key: 'stock_html'}},
        {id: 9, name: 'A portal Flow'}],
    activity: {workers: {online: 2}, active_runs: [
        {id: 31, flow_id: 7, status: 'running', live: {stage: 'Run refresh_and_deploy.py'}, progress: {runners: [{id: 'worker-<1>'}]}},
        {id: 32, flow_id: 9, status: 'running'},                       // not an HTML report
        {id: 33, flow_id: 8, status: 'succeeded'},                     // finished
    ]},
};
same(appContext._flowHtmlActiveRuns(liveState).map(item => [item.run.id, item.flow.name]), [[31, 'sales_daily_html']]);
const livePane = appContext._flowHtmlLiveHtml(liveState);
assert.match(livePane, /<section id="flow-html-live"[^>]*aria-labelledby="flow-html-live-heading" >/);
assert.match(livePane, /Reports refreshing now<\/h2><span id="flow-html-live-count">1 active<\/span><span id="flow-html-workers">2 online workers/);
assert.match(livePane, /data-flow-id="7" data-run-id="31"/);
assert.match(livePane, /<div class="flow-row-progress"><progress data-worker="worker-<1>">Run refresh_and_deploy\.py<\/progress>/);
assert.match(livePane, /href="\/flow-runs\/31"[^>]*>Live log<\/a><button class="[^"]*flow-stop" type="button" data-id="7"/);
// Nothing refreshing: the pane is there, hidden, so it can appear without a redraw.
assert.match(appContext._flowHtmlLiveHtml({flows: liveState.flows, activity: {workers: {online: 0}, active_runs: []}}), /id="flow-html-live"[^>]* hidden>[\s\S]*0 online workers/);
// The line itself says what the run is doing instead of sending people to the log.
assert.match(appContext._flowHtmlLastHtml({}, liveState.activity.active_runs[0]), /<small>Run refresh_and_deploy\.py<\/small>/);
assert.match(appContext._flowHtmlLastHtml({}, {id: 40, status: 'queued'}), /<small>Waiting for a worker<\/small>/);

console.log('HTML report display tests passed');
