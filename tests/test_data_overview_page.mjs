// The dashboard's top part: the numbers, then HTML reports, materialized views and
// tables as three lists that open and close, each saying in red how many of its
// rows need someone and why, with their two dates; whose it shows; where the
// numbers and the reasons lead; and how data up to is read: every query at once,
// or the one of a single table or view.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = name => fs.readFileSync(new URL(`../app/static/${name}`, import.meta.url), 'utf8');
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'}[char]));
const settle = async () => { for (let turn = 0; turn < 12; turn++) await Promise.resolve(); };

const requests = [], timers = [], kept = {}, flowsOpened = [], focused = [];
const request = (method, url) => new Promise((resolve, reject) => requests.push({method, url, resolve, reject}));
const take = (method, url) => {
    const index = requests.findIndex(item => item.method === method && item.url === url);
    assert.ok(index >= 0, `${method} ${url} was asked for; pending: ${requests.map(item => `${item.method} ${item.url}`).join(', ') || 'none'}`);
    return requests.splice(index, 1)[0];
};
function node(extra = {}) {
    return {innerHTML: '', textContent: '', hidden: false, disabled: false, dataset: {}, listeners: {}, contains: () => false,
            addEventListener(type, fn) { this.listeners[type] = fn; }, scrollIntoView() { this.scrolled = true; }, ...extra};
}
const elements = {};
for (const id of ['ov-tiles', 'ov-objects', 'ov-table', 'ov-notes', 'ov-checked', 'ov-refresh', 'ov-search', 'ov-owner', 'data-issues']) elements[id] = node();
const documentStub = {hidden: false, activeElement: null, getElementById: id => elements[id] || null,
    querySelector: selector => ({focus() { focused.push(selector); }})};
const cards = {counts: {open: 5, wrong: 1, fixed: 0, invalid: 0, fixed_recently: 2}, bound: null, shown: [], disposed: 0, owner: 'all', owners: [], renders: 0};
const context = {
    window: {_currentUser: {person_id: 2}, _flowShowFailed: (owner, reports) => flowsOpened.push(reports ? `${owner} reports` : owner), DataValidation: {
        render: async () => { cards.renders += 1; return '<section id="data-issues">cards</section>'; }, counts: () => cards.counts,
        owner: () => cards.owner, setOwner: async value => { cards.owner = value; cards.owners.push(value); },
        bind: changed => { cards.bound = changed; }, show: view => cards.shown.push(view), dispose: () => { cards.disposed += 1; },
    }},
    document: documentStub, esc, Intl, Date, Number, String, Boolean, Math, Promise,
    localStorage: {getItem: key => kept[key] ?? null, setItem: (key, value) => { kept[key] = value; }},
    setTimeout: (fn, delay) => timers.push({fn, delay}), clearTimeout: id => { if (id) timers[id - 1] = null; },
    api: url => request('GET', url), apiPost: url => request('POST', url),
};
vm.createContext(context);
vm.runInContext(read('data_overview.js'), context);
const page = context.window.DataOverview;
const {tilesHtml, groupsHtml, groupHtml, tableHtml, rowHtml, rows, noteHtml, ownerHtml, ago, shown, upToHtml, state} = page._test;

let sourceIds = 0;
const item = (name, extra = {}) => ({name, source_id: ++sourceIds, database: 'analytics', kind: 'table', last_refreshed: '2026-12-14T03:10:00Z',
    refreshed_from: 'Last write PostgreSQL reported at the latest freshness check', data_up_to: '2026-12-13',
    up_to_state: 'value', up_to_error: null, up_to_read_at: '2026-12-14T06:30:00Z',
    flow_id: null, flow_name: null, owner_ids: [], attention: [], ...extra});
const noQuery = {data_up_to: null, up_to_state: 'none', up_to_read_at: null};
const report = (name, extra = {}) => ({id: 1, name, kind: 'report', flow_id: 9, flow_name: `${name} refresh`, owner_ids: [],
    last_refreshed: '2026-12-14T02:00:00Z', refreshed_from: 'Last refresh that published the report', data_up_to: '2026-12-12', reads: [], attention: [], ...extra});
const failed = (flow, owner = null, report = false) => ({kind: 'failed', html_report: report, flow_id: 1, flow_name: flow, owner_id: owner});
const review = (flow, count = 1, owner = null) => ({kind: 'review', count, flow_id: 1, flow_name: flow, owner_id: owner});
const fix = (flow, count = 1, owner = null) => ({kind: 'fix', count, flow_id: 1, flow_name: flow, owner_id: owner});
const people = [{id: 1, name: 'Ana Costa'}, {id: 2, name: 'Omar <Haddad>'}, {id: 3, name: 'Sara Nasser'}];
const data = (items, extra = {}) => ({
    people,
    failed_flows: {count: 0, flows: []},
    reports: [],
    objects: {items, checked_at: '2026-12-14T06:00:00Z', hidden_databases: []},
    ...extra,
});
const TABLE = ['table', 'Tables', 'Last refreshed'];

// --- Dates ---------------------------------------------------------------------------

const now = Date.parse('2026-12-14T12:00:00Z');
assert.equal(ago('2026-12-14T11:59:40Z', now), 'just now');
assert.equal(ago('2026-12-14T11:15:00Z', now), '45 min ago');
assert.equal(ago('2026-12-13T06:00:00', now), '30 h ago', 'a stored instant without a zone is UTC');
assert.equal(ago('2026-12-01T12:00:00Z', now), '13 d ago');
assert.equal(ago(null, now), '');
assert.equal(shown('2026-12-13'), '13 Dec 2026', 'a date stays a date, whatever the time zone');
assert.equal(shown('2026-12-13T21:30:00Z'), '14 Dec, 01:30', 'an instant is shown in Dubai time');
assert.equal(shown(''), '');

// --- The numbers at the top ---------------------------------------------------------------

const failing = {failed_flows: {count: 4, flows: ['A', 'B <b>', 'C', 'D'].map((name, id) => ({id, name}))}};
const tiles = tilesHtml(failing, {open: 5, wrong: 3, fixed_recently: 2});
assert.match(tiles, /class="ov-tile ov-bad" data-tile="flows"><strong>4<\/strong><span>Failed Flows in production<\/span><small>A, B &lt;b&gt;, C \+1<\/small>/);
assert.match(tiles, /class="ov-tile ov-bad" data-tile="open"><strong>5<\/strong><span>Data issues to review<\/span><\/button>/);
assert.match(tiles, /class="ov-tile" data-tile="fixed"><strong>2<\/strong><span>Fixed in the last 24 hours<\/span><\/button>$/, 'the third number is what was fixed in the last day, and is never red');
assert.doesNotMatch(tiles, /Marked wrong|data-tile="wrong"/);
const calm = tilesHtml({failed_flows: {count: 0, flows: []}}, {open: 0, wrong: 0, fixed_recently: 0});
assert.doesNotMatch(calm, /ov-bad|<small>/);
assert.match(calm, /class="ov-tile ov-unknown" data-tile="fixed"><strong>0</, 'nothing fixed is neither good nor bad');

// --- A row ---------------------------------------------------------------------------------

const plain = rowHtml(item('staging.sales_<raw>'));
assert.match(plain, /<tr class="">\s*<td class="ov-name">staging\.sales_&lt;raw&gt;<\/td>\s*<td>14 Dec, 07:10<span class="ov-age" title="Last write PostgreSQL reported at the latest freshness check">/);
assert.match(plain, /<td class="ov-upto">13 Dec 2026<span class="ov-age" title="When its query last ran">[^<]+<\/span><button type="button" class="ov-read" data-read="1" title="Run its query now" aria-label="Read data up to for staging\.sales_&lt;raw&gt; now">Read<\/button><\/td>/,
    'its value, when its query last ran, and a button to run it again');
assert.match(plain, /<td class="ov-reasons"><\/td>/, 'nothing to say when nothing is wrong');
const unknown = rowHtml(item('staging.new', {last_refreshed: null, ...noQuery, source_id: 41}));
assert.equal((unknown.match(/Not known/g) || []).length, 1, 'a missing date says so instead of leaving a gap');
assert.match(unknown, /<td class="ov-upto"><a class="ov-set" href="#settings\/dashboard" data-set="41">Set a query<\/a><\/td>/,
    'a table without a query says where to give it one, and has nothing to read yet');

// Data up to: one value from the table's own query, or why there is none.
assert.equal(page.upTo('2026-12-13'), '13 Dec 2026');
assert.equal(page.upTo('2026-W50'), '2026-W50', 'a week number is shown as the query returned it');
assert.equal(upToHtml(item('t', {data_up_to: null, up_to_state: 'off', up_to_read_at: null})), '<span class="ov-dim">Not monitored</span>',
    'left out on purpose: no value, no link and no button');
assert.match(upToHtml(item('t', {data_up_to: null, up_to_state: 'pending', up_to_read_at: null, source_id: 42})),
    /^<span class="ov-dim">Not read yet<\/span><button type="button" class="ov-read" data-read="42"/, 'a saved query that has not run yet can be run');
assert.match(upToHtml(item('t', {data_up_to: '2026-W50'})), /^2026-W50<span class="ov-age"/);
const stale = upToHtml(item('t', {up_to_state: 'error', up_to_error: 'column "week_<endd>" does not exist'}));
assert.match(stale, /^13 Dec 2026<span class="ov-age"[^>]*>[^<]+<\/span><span class="ov-read-failed" title="column &quot;week_&lt;endd&gt;&quot; does not exist">Query failed<\/span><button/,
    'a failed read keeps the last value and says in words that it failed, with the reason');
assert.match(upToHtml(item('t', {data_up_to: null, up_to_state: 'error', up_to_error: 'x'})), /^<span class="ov-read-failed" title="x">Query failed<\/span><button/,
    'with no earlier value there is only the failure');
assert.equal(upToHtml(report('r', {data_up_to: null})), '<span class="ov-dim">Not known</span>');
assert.equal(upToHtml(report('r')), '12 Dec 2026', 'a report has no query of its own, so no button');
const marked = rowHtml(item('staging.orders', {flow_name: 'Orders', attention: [failed('Orders', 2), review('Sales <weekly>', 2), fix('Orders', 1, 2)]}));
assert.match(marked, /<tr class="ov-flagged">/);
assert.match(marked, /<td>Orders<\/td>\s*<td><\/td>\s*<td class="ov-reasons"><button type="button" class="ov-reason" data-reason="failed" data-flow-owner="2">Flow failed · Orders<\/button>/,
    'what is wrong is written and names the Flow, not only coloured');
assert.match(marked, /data-reason="review" data-flow-owner="">2 data issues to review · Sales &lt;weekly&gt;<\/button><button[^>]*data-reason="fix" data-flow-owner="2">1 data issue to fix · Orders<\/button><\/td>/);
const reportRow = rowHtml(report('Inflow <outflow>', {reads: ['reporting.mv_a', 'staging.b'], attention: [review('Sales weekly')]}));
assert.match(reportRow, /<td class="ov-name ov-report">Inflow &lt;outflow&gt;<span class="ov-reads">Reads reporting\.mv_a, staging\.b<\/span><\/td>/, 'a report says what it reads');
assert.match(reportRow, /14 Dec, 06:00<span class="ov-age" title="Last refresh that published the report">/);
// A report that reads many tables names the first three, so the list stays as wide as the page;
// the rest open on request, and on their own when what is searched for is among them.
const many = ['a.t1', 'a.t2', 'a.t3', 'a.t4', 'a.t5'];
const wide = report('Wide <one>', {id: 7, reads: many});
assert.match(rowHtml(wide), /<span class="ov-reads">Reads a\.t1, a\.t2, a\.t3 <button type="button" class="ov-more" data-more="7" aria-expanded="false">and 2 more<\/button><\/span>/);
assert.doesNotMatch(rowHtml(wide), /a\.t4|a\.t5/, 'the fourth and fifth wait behind the button');
assert.match(rowHtml(report('Four', {id: 8, reads: many.slice(0, 4)})), /a\.t3 <button[^>]*>and 1 more<\/button>/);
assert.doesNotMatch(rowHtml(report('Three', {id: 9, reads: many.slice(0, 3)})), /ov-more/, 'three are named as they are');
state.readsOpen.add(7);
assert.match(rowHtml(wide), /Reads a\.t1, a\.t2, a\.t3, a\.t4, a\.t5 <button type="button" class="ov-more" data-more="7" aria-expanded="true">Show fewer<\/button><\/span>/, 'opened, every table is named');
assert.doesNotMatch(rowHtml(report('Other', {id: 8, reads: many})), /a\.t4/, 'opening one report leaves the others as they were');
state.readsOpen.clear();
state.text = 'T5';
assert.match(rowHtml(wide), /Reads a\.t1, a\.t2, a\.t3, a\.t4, a\.t5<\/span>/, 'a search that matches a table behind the button shows it');
state.text = 't2';
assert.match(rowHtml(wide), /a\.t3 <button[^>]*>and 2 more<\/button>/, 'a match among the first three leaves the rest closed');
state.text = '';
assert.match(reportRow, /<td class="ov-upto">12 Dec 2026<\/td>\s*<td>Inflow &lt;outflow&gt; refresh<\/td>/);
assert.match(reportRow, /1 data issue to review · Sales weekly</, 'the Flow run succeeded, and there is still a data issue behind the report');
assert.match(rowHtml(report('Price watch', {attention: [failed('Price watch', 2, true)]})), /data-reason="failed" data-flow-owner="2" data-report="1">Flow failed · Price watch</,
    'a failed refresh is marked as a report\'s, for where its link leads');
assert.doesNotMatch(marked, /data-report/);

// --- Three lists: order, search, and what is open ----------------------------------------------

const list = [
    item('staging.b', {last_refreshed: '2026-12-10T00:00:00Z', data_up_to: '2026-12-09'}),
    item('staging.a', {last_refreshed: null, ...noQuery}),
    item('reporting.mv_c', {kind: 'view', last_refreshed: '2026-12-14T00:00:00Z', flow_name: 'Orders', attention: [review('Orders')]}),
    item('reporting.mv_quiet', {kind: 'view'}),
    item('staging.d', {last_refreshed: '2026-12-12T00:00:00Z', flow_name: 'Stock', attention: [failed('Stock')]}),
];
const world = data(list, {reports: [report('Price watch'), report('Inflow outflow', {reads: ['reporting.mv_c'], attention: [review('Orders'), fix('Returns')]})]});
state.data = world;
const names = group => Array.from(rows(world, group), entry => entry.name);
assert.deepEqual(names('table'), ['staging.d', 'staging.a', 'staging.b'], 'what needs someone comes first, then by name');
assert.deepEqual(names('view'), ['reporting.mv_c', 'reporting.mv_quiet']);
assert.deepEqual(names('report'), ['Inflow outflow', 'Price watch']);
Object.assign(state, {sort: 'refreshed', down: false});
assert.deepEqual(names('table'), ['staging.b', 'staging.d', 'staging.a'], 'oldest first, unknown last');
state.down = true;
assert.deepEqual(names('table'), ['staging.d', 'staging.b', 'staging.a'], 'unknown stays last when the order is reversed');
Object.assign(state, {sort: 'flag', down: false});

// All three start closed: a heading each, how many it holds and, in red, how many need someone.
const closed = groupsHtml(world);
assert.match(closed, /data-toggle="report" aria-expanded="false" aria-controls="ov-group-report">\s*<span class="ov-caret" aria-hidden="true">▸<\/span><span class="ov-group-name">HTML reports<\/span>\s*<span class="ov-group-count">2<\/span>\s*<span class="ov-need"><b>1<\/b> needs attention<\/span>/);
assert.match(closed, /<span class="ov-group-name">Materialized views<\/span>\s*<span class="ov-group-count">2<\/span>\s*<span class="ov-need"><b>1<\/b> needs attention<\/span>/);
assert.match(closed, /<span class="ov-group-name">Tables<\/span>\s*<span class="ov-group-count">3<\/span>\s*<span class="ov-need"><b>1<\/b> needs attention<\/span>/);
assert.ok(closed.indexOf('HTML reports') < closed.indexOf('Materialized views') && closed.indexOf('Materialized views') < closed.indexOf('>Tables<'), 'reports, then views, then tables');
assert.equal((closed.match(/<div id="ov-group-(report|view|table)" hidden><\/div>/g) || []).length, 3, 'a closed list draws no rows');
assert.doesNotMatch(closed, /<table/);
assert.match(groupHtml(data([item('a', {attention: [failed('X')]}), item('b', {attention: [fix('Y')]}), item('c')]), TABLE), /<span class="ov-need"><b>2<\/b> need attention<\/span>/,
    'a valid issue still to fix keeps its table marked');
assert.doesNotMatch(groupHtml(data([item('a')]), TABLE), /ov-need/, 'no red number when nothing needs anyone');

// Searching opens the lists that hold a match, by name, Flow, what a report reads, or the Flow behind a reason.
state.text = 'ORD';
assert.deepEqual([names('report'), names('view'), names('table')], [['Inflow outflow'], ['reporting.mv_c'], []], 'a view by its Flow, a report by the Flow behind its issue');
const searched = groupsHtml(world);
assert.match(searched, /data-toggle="view" aria-expanded="true"[^>]*>\s*<span class="ov-caret" aria-hidden="true">▾<.*<div id="ov-group-view"><div class="ov-table-wrap"><table/s);
assert.match(searched, /data-toggle="table" aria-expanded="false".*<div id="ov-group-table" hidden><\/div>/s, 'a list without a match stays closed');
state.text = 'mv_c';
assert.deepEqual(names('report'), ['Inflow outflow'], 'a report is found by what it reads');
state.text = 'returns';
assert.deepEqual(names('report'), ['Inflow outflow']);
state.text = '';

const opened = tableHtml(world, 'table', 'Last refreshed');
assert.match(opened, /data-sort="refreshed">Last refreshed<.*data-sort="up_to">Data up to<.*data-sort="flow">Flow<.*<th>Needs attention<\/th>/s);
assert.match(tableHtml(world, 'report', 'Last published'), /data-sort="refreshed">Last published</);
assert.match(tableHtml(data([]), 'table', 'Last refreshed'), /No table is known yet\. They are listed after a scan/);
assert.match(tableHtml(data([]), 'view', 'Last refreshed'), /No materialized view is known yet\./);
assert.match(tableHtml(data([]), 'report', 'Last published'), /No HTML report is refreshed by a Flow yet\. They are set up in Flows &gt; HTML Reports\./);

// --- Whose: the person using this browser, someone else, everything, or what nobody owns ------------

assert.match(ownerHtml(people), /^<label class="ov-owner">Owner <select id="ov-owner"><option value="2">Omar &lt;Haddad&gt; \(you\)<\/option><option value="all" selected>All<\/option><option value="1">Ana Costa<\/option><option value="3">Sara Nasser<\/option><option value="none">No owner<\/option><\/select><\/label>$/,
    'the person using this browser comes first, then All, the others, and No owner');
cards.owner = '2';
assert.match(ownerHtml(people), /<option value="2" selected>Omar &lt;Haddad&gt; \(you\)</);
context.window._currentUser = {person_id: null};
assert.match(ownerHtml(people), /^<label class="ov-owner">Owner <select id="ov-owner"><option value="all">All<\/option><option value="1">Ana Costa</, 'nobody chosen on this browser: no "you"');
context.window._currentUser = {person_id: 2};

const owned = data([
    item('staging.mine', {owner_ids: [2], flow_name: 'Orders', attention: [failed('Orders', 2)]}),
    item('staging.theirs', {owner_ids: [1], attention: [review('Sales', 1, 1)]}),
    item('reporting.mv_shared', {kind: 'view', owner_ids: [1, 2]}),
    item('staging.nobody'),
], {reports: [report('My report', {owner_ids: [2]}), report('Their report', {owner_ids: [1]})]});
state.data = owned;
const whose = () => ['report', 'view', 'table'].map(group => Array.from(rows(owned, group), entry => entry.name));
assert.deepEqual(whose(), [['My report'], ['reporting.mv_shared'], ['staging.mine']], 'a view built on two people\'s tables is in both lists; a report follows its Flow\'s owner');
assert.match(groupHtml(owned, TABLE), /<span class="ov-group-count">1<\/span>\s*<span class="ov-need"><b>1<\/b> needs attention/, 'the counts on a heading are the owner\'s');
cards.owner = '1';
assert.deepEqual(whose(), [['Their report'], ['reporting.mv_shared'], ['staging.theirs']]);
cards.owner = 'none';
assert.deepEqual(whose(), [[], [], ['staging.nobody']]);
assert.doesNotMatch(groupHtml(owned, TABLE), /ov-need/);
cards.owner = 'all';
assert.deepEqual(whose().map(found => found.length), [2, 1, 3]);
assert.match(rowHtml(owned.objects.items[2]), /<td>Ana Costa, Omar &lt;Haddad&gt;<\/td>/, 'the Owner column names them');
assert.match(tableHtml(owned, 'table', 'Last refreshed'), /data-sort="owner" title="A table belongs to the owner of the Flow that loads it, a materialized view to the owners of the tables it reads, an HTML report to the owner of the Flow that refreshes it\.">Owner</);
state.sort = 'owner';
assert.deepEqual(Array.from(rows(owned, 'table'), entry => entry.name), ['staging.theirs', 'staging.mine', 'staging.nobody'], 'by owner, unowned last');
state.sort = 'flag';

const failedFor = {failed_flows: {count: 3, flows: [{id: 1, name: 'Mine', owner_id: 2}, {id: 2, name: 'Theirs', owner_id: 1}, {id: 3, name: 'Unowned', owner_id: null}]}};
const none = {open: 0, wrong: 0, fixed_recently: 0};
cards.owner = '2';
assert.match(tilesHtml(failedFor, {...none, open: 1}), /data-tile="flows"><strong>1<\/strong><span>Failed Flows in production<\/span><small>Mine<\/small>/, 'only this owner\'s failed Flows are counted');
cards.owner = 'none';
assert.match(tilesHtml(failedFor, none), /<strong>1<\/strong><span>Failed Flows in production<\/span><small>Unowned</);
cards.owner = 'all';
assert.match(tilesHtml(failedFor, none), /<strong>3<\/strong>/);

// Someone with nothing in a list: it says so and offers everything.
cards.owner = '3';
assert.match(tableHtml(owned, 'table', 'Last refreshed'), /^<div class="empty-state">None of these belong to Sara Nasser\. <button type="button" class="btn-sm btn-outline" data-owner="all">Show all<\/button><\/div>$/);
assert.match(groupHtml(owned, TABLE), /<span class="ov-group-count">0<\/span>/);
cards.owner = 'none';
assert.match(tableHtml(data([owned.objects.items[0]]), 'table', 'Last refreshed'), /Every one of these has an owner\..*data-owner="all">Show all</);
cards.owner = 'all';
state.data = null;

// --- The line under the search ----------------------------------------------------------------

assert.equal(noteHtml({hidden_databases: []}), '', 'nothing to say when every database is listed');
assert.equal(noteHtml({}), '');
assert.equal(noteHtml({hidden_databases: ['archive', 'old <db>']}),
    '<span class="ov-note">Not listed: archive, old &lt;db&gt;. <a href="#settings/dashboard">Settings &gt; Dashboard</a></span>',
    'databases left out in Settings are named, with where to bring them back');

// --- A failed load says so and can be tried again; it never throws into the page around it --------

const failedOpen = page.render();
take('GET', '/api/overview').reject(new Error('The server is starting.'));
const failedHtml = await failedOpen;
assert.match(failedHtml, /id="ov-failed"><span class="ov-note ov-error" role="alert">Flows, tables and data issues could not be loaded\. The server is starting\.<\/span>\s*<button type="button" class="btn-sm btn-outline" id="ov-retry">Try again<\/button>/);
// As in a document: replacing the message takes its button with it.
let replaced = '';
elements['ov-failed'] = {set outerHTML(html) { replaced = html; delete elements['ov-failed']; delete elements['ov-retry']; }};
elements['ov-retry'] = node();
const tryAgain = elements['ov-retry'];
page.bind();
assert.equal(cards.bound, null, 'nothing else is wired while the load has failed');
assert.deepEqual(timers, [], 'and nothing is polled');
tryAgain.listeners.click();
tryAgain.listeners.click();
assert.equal(requests.filter(entry => entry.url === '/api/overview').length, 1, 'a second click while trying again sends nothing');
take('GET', '/api/overview').resolve(data([item('staging.a')]));
await settle();
assert.match(replaced, /^<div class="ov-page">\s*<div class="ov-top">.*<div class="ov-tiles" id="ov-tiles">/s, 'the page replaces the message');
assert.equal(typeof cards.bound, 'function', 'and is wired as usual');
page.dispose();
timers.length = 0;
Object.assign(cards, {bound: null, disposed: 0});

// --- Opening, opening a list, Read all, Read, and following the cards --------------------------------

const rendering = page.render();
take('GET', '/api/overview').resolve(data([item('staging.a')], failing));
const html = await rendering;
assert.match(html, /<div class="ov-top"><label class="ov-owner">Owner <select id="ov-owner">.*<div class="ov-tiles" id="ov-tiles">.*<section class="ov-section" id="ov-objects">.*HTML reports.*Materialized views.*>Tables<.*<section id="data-issues">cards<\/section>/s,
    'whose, the numbers, then reports, views and tables, then the data issue cards');
assert.doesNotMatch(html, /<h1|<h2|<p /, 'no title block and no explanatory paragraph');
assert.doesNotMatch(html, /<table/, 'every list is closed on a first visit');
assert.match(html, /<span class="ov-note" id="ov-checked">Last refreshed checked [^<·]+<\/span>/);
assert.match(html, /id="ov-refresh" title="Run every data up to query now">Read all<\/button>/);
page.bind();
assert.equal(typeof cards.bound, 'function');
assert.deepEqual(timers.filter(Boolean).map(timer => timer.delay), [60000]);

// A heading opens its list and closes it again; the choice is kept for this browser and the heading keeps the keyboard.
const section = what => elements['ov-objects'].listeners.click({target: {id: what.id || '',
    closest: selector => (selector === `[data-${what.name}]` ? {dataset: what.dataset} : null)}});
const heading = group => section({name: 'toggle', dataset: {toggle: group}});
heading('table');
assert.equal(kept['dashboard-open-sections'], '["table"]');
assert.match(elements['ov-table'].innerHTML, /data-toggle="table" aria-expanded="true".*<div id="ov-group-table"><div class="ov-table-wrap"><table.*staging\.a/s);
assert.match(elements['ov-table'].innerHTML, /<div id="ov-group-view" hidden><\/div>/, 'the others stay as they were');
assert.equal(focused.at(-1), '[data-toggle="table"]');
heading('table');
assert.equal(kept['dashboard-open-sections'], '[]');
assert.doesNotMatch(elements['ov-table'].innerHTML, /<table/);
heading('table');

const refresh = elements['ov-refresh'];
const press = () => section({id: 'ov-refresh'});
press();
press();
assert.equal(requests.filter(entry => entry.method === 'POST').length, 1, 'a second click while reading sends nothing');
assert.ok(refresh.disabled && refresh.textContent === 'Reading…');
take('POST', '/api/overview/refresh').resolve(data([item('staging.a', {data_up_to: '2026-12-14'})]));
await settle();
assert.match(elements['ov-table'].innerHTML, /14 Dec 2026/);
assert.ok(!refresh.disabled && refresh.textContent === 'Read all');
assert.match(elements['ov-tiles'].innerHTML, /data-tile="flows"><strong>0</, 'the numbers follow the same answer');

press();
take('POST', '/api/overview/refresh').reject(new Error('The server is busy.'));
await settle();
assert.match(elements['ov-notes'].innerHTML, /Not read\. The server is busy\./);
assert.ok(!refresh.disabled, 'the button works again after a refusal');
assert.match(elements['ov-table'].innerHTML, /14 Dec 2026/, 'the list stays as it was');

// Read on one row runs that table's query only, and the row shows what it gave.
press();
take('POST', '/api/overview/refresh').resolve(data([item('staging.a', {source_id: 7}), item('staging.b', {source_id: 8})]));
await settle();
const readRow = id => section({name: 'read', dataset: {read: String(id)}});
readRow(7);
readRow(7);
assert.equal(requests.filter(entry => entry.method === 'POST').length, 1, 'a second click while its query runs sends nothing');
assert.match(elements['ov-table'].innerHTML, /data-read="7" disabled[^>]*>Reading…<\/button>.*data-read="8" title[^>]*>Read<\/button>/s, 'only that row is busy');
assert.equal(elements['ov-notes'].innerHTML, '', 'the earlier refusal is no longer shown');
take('POST', '/api/overview/up-to/7/read').resolve({query: 'SELECT 1', monitored: true, state: 'value', data_up_to: '2026-12-15', error: null, read_at: '2026-12-15T09:00:00Z'});
await settle();
assert.match(elements['ov-table'].innerHTML, /staging\.a.*15 Dec 2026.*data-read="7" title[^>]*>Read<\/button>.*staging\.b.*13 Dec 2026/s);
// Its query fails: the row keeps the last value and says so.
readRow(7);
take('POST', '/api/overview/up-to/7/read').resolve({query: 'SELECT 1', monitored: true, state: 'error', data_up_to: '2026-12-15', error: 'relation "x" does not exist', read_at: '2026-12-15T09:05:00Z'});
await settle();
assert.match(elements['ov-table'].innerHTML, /15 Dec 2026.*<span class="ov-read-failed" title="relation &quot;x&quot; does not exist">Query failed<\/span>/s);
// The request itself is refused: said under the search, and the button works again.
readRow(8);
take('POST', '/api/overview/up-to/8/read').reject(new Error('This table or view is no longer listed.'));
await settle();
assert.match(elements['ov-notes'].innerHTML, /ov-error">Not read\. This table or view is no longer listed\./);
assert.match(elements['ov-table'].innerHTML, /data-read="8" title[^>]*>Read<\/button>/);
// "Set a query" tells Settings which table it was clicked on; the link itself does the navigating.
section({name: 'set', dataset: {set: '41'}});
assert.equal(context.window.settingsUpToAsked, 41);
// With no query anywhere there is nothing for Read all to run.
press();
take('POST', '/api/overview/refresh').resolve(data([item('staging.a', noQuery), item('staging.c', {data_up_to: null, up_to_state: 'off', up_to_read_at: null})]));
await settle();
assert.equal(refresh.hidden, true);
press();
take('POST', '/api/overview/refresh').resolve(data([item('staging.a', {data_up_to: '2026-12-14'})]));
await settle();
assert.equal(refresh.hidden, false);

// A card was decided: the numbers follow at once and the lists are read again once.
cards.counts = {open: 4, wrong: 1, fixed: 0, invalid: 1, fixed_recently: 2};
cards.bound();
assert.match(elements['ov-tiles'].innerHTML, /data-tile="open"><strong>4</);
take('GET', '/api/overview').resolve(data([item('staging.a')]));
await settle();
cards.bound();
assert.equal(requests.length, 0, 'nothing is read again when the counts did not move');
// A valid issue moves from "to review" to "to fix": the reason on its rows changes, so they are read again.
cards.counts = {open: 3, wrong: 2, fixed: 0, invalid: 1, fixed_recently: 2};
cards.bound();
take('GET', '/api/overview').resolve(data([item('staging.a', {attention: [fix('Sales weekly')]})]));
await settle();
assert.match(elements['ov-table'].innerHTML, /1 data issue to fix · Sales weekly/);
// Fixed: the third number follows, and the row is clean again.
cards.counts = {open: 3, wrong: 1, fixed: 1, invalid: 1, fixed_recently: 3};
cards.bound();
assert.match(elements['ov-tiles'].innerHTML, /data-tile="fixed"><strong>3</);
take('GET', '/api/overview').resolve(data([item('staging.a')]));
await settle();
assert.doesNotMatch(elements['ov-table'].innerHTML, /ov-need|ov-reason"/);

// Another owner: the numbers and the lists follow at once, and the cards are told.
const mixed = data([item('staging.mine', {owner_ids: [2]}), item('staging.theirs', {owner_ids: [1]})], failedFor);
{
    cards.bound();      // nothing moved
    state.data = mixed;
    elements['ov-owner'].listeners.change({target: {value: '2'}});
    assert.deepEqual(cards.owners, ['2'], 'the cards and their counts follow the same owner');
    assert.match(elements['ov-table'].innerHTML, /staging\.mine/);
    assert.doesNotMatch(elements['ov-table'].innerHTML, /staging\.theirs/);
    assert.match(elements['ov-tiles'].innerHTML, /data-tile="flows"><strong>1<\/strong>/);
    elements['ov-owner'].listeners.change({target: {value: '3'}});
    assert.match(elements['ov-table'].innerHTML, /None of these belong to Sara Nasser\./);
    // "Show all" in that message does what the box does, and the box says so.
    section({name: 'owner', dataset: {owner: 'all'}});
    assert.equal(cards.owner, 'all');
    assert.equal(elements['ov-owner'].value, 'all');
    assert.match(elements['ov-table'].innerHTML, /staging\.theirs/);
    assert.equal(requests.length, 0, 'the choice is applied to what is already loaded');
}

// Sorting from a column heading.
section({name: 'sort', dataset: {sort: 'up_to'}});
assert.match(elements['ov-table'].innerHTML, /Data up to ↑/);
section({name: 'sort', dataset: {sort: 'up_to'}});
assert.match(elements['ov-table'].innerHTML, /Data up to ↓/);

// The numbers lead somewhere: failed Flows to the Flows list filtered to them, for the owner shown here.
const tile = name => elements['ov-tiles'].listeners.click({target: {closest: () => ({dataset: {tile: name}})}});
tile('flows');
cards.owner = 'none';
tile('flows');
cards.owner = '2';
tile('flows');
assert.deepEqual(flowsOpened, ['all', 'unassigned', '2'], 'the Flows list is told whose failed Flows to show');
// A failed report refresh is not in the Flows list: when those are all that failed, the HTML Reports tab opens.
flowsOpened.length = 0;
const before = state.data;
state.data = data([], {failed_flows: {count: 2, flows: [{id: 1, name: 'Price watch', owner_id: 2, html_report: true}, {id: 2, name: 'Orders', owner_id: 1, html_report: false}]}});
tile('flows');
cards.owner = 'all';
tile('flows');
state.data = data([], {failed_flows: {count: 0, flows: []}});
tile('flows');
assert.deepEqual(flowsOpened, ['2 reports', 'all', 'all'], 'only report refreshes failed: the reports; any ordinary Flow, or none: the list');
state.data = before;
cards.owner = '2';
tile('fixed');
tile('open');
assert.deepEqual(cards.shown, ['fixed', 'open']);
assert.ok(elements['data-issues'].scrolled);

// So does each reason on a row. A view of mine can need someone because of another person's Flow:
// then everyone's failed Flows, or everyone's cards, are shown, since mine would not hold it.
const reason = (kind, flowOwner, report = '') => section({name: 'reason', dataset: {reason: kind, flowOwner, report}});
flowsOpened.length = cards.shown.length = cards.owners.length = 0;
reason('failed', '2');
reason('failed', '1');
reason('failed', '');
reason('failed', '2', '1');
assert.deepEqual(flowsOpened, ['2', 'all', 'all', '2 reports'], 'a failed report refresh opens the HTML Reports tab');
reason('fix', '2');
assert.deepEqual([cards.shown, cards.owners, cards.owner], [['wrong'], [], '2'], 'my own Flow: my cards, on To fix');
reason('review', '1');
assert.deepEqual([cards.shown, cards.owners, cards.owner], [['wrong', 'open'], ['all'], 'all'], 'someone else\'s Flow: the Owner box widens to All');
assert.equal(elements['ov-owner'].value, 'all');

// The minute poll: not while hidden, not while typing in the search box.
const tick = () => timers.findLast(timer => timer && timer.delay === 60000).fn();
documentStub.hidden = true;
tick();
await settle();
assert.equal(requests.length, 0, 'a hidden tab does not ask');
documentStub.hidden = false;
documentStub.activeElement = elements['ov-search'];
elements['ov-table'].innerHTML = 'as typed';
tick();
take('GET', '/api/overview').resolve(data([item('staging.z')]));
await settle();
assert.equal(elements['ov-table'].innerHTML, 'as typed', 'the lists are not replaced under the search box in use');
// A heading that has the keyboard keeps it when the lists are read again.
documentStub.activeElement = {dataset: {toggle: 'view'}};
elements['ov-table'].contains = target => target === documentStub.activeElement;
focused.length = 0;
tick();
take('GET', '/api/overview').resolve(data([item('staging.z')]));
await settle();
assert.match(elements['ov-table'].innerHTML, /staging\.z/);
assert.deepEqual(focused, ['[data-toggle="view"]']);
documentStub.activeElement = null;

// Typing in the search box redraws the lists with the ones that match open.
elements['ov-search'].listeners.input({target: {value: 'STAGING'}});
assert.match(elements['ov-table'].innerHTML, /data-toggle="table" aria-expanded="true"/);
assert.match(elements['ov-table'].innerHTML, /data-toggle="view" aria-expanded="false"/);
elements['ov-search'].listeners.input({target: {value: 'no such thing'}});
assert.doesNotMatch(elements['ov-table'].innerHTML, /<table/);
assert.equal((elements['ov-table'].innerHTML.match(/<span class="ov-group-count">0<\/span>/g) || []).length, 3, 'each heading says it holds no match');
elements['ov-search'].listeners.input({target: {value: ''}});

page.dispose();
assert.equal(timers.filter(Boolean).length, 0);
assert.equal(cards.disposed, 1, 'leaving the dashboard stops the cards too');

// A remembered owner who is no longer a user: everything is shown, and the cards are read again for it.
Object.assign(cards, {owner: '77', owners: [], renders: 0});
const gone = page.render();
take('GET', '/api/overview').resolve(data([item('staging.a', {owner_ids: [1]})]));
const goneHtml = await gone;
assert.deepEqual(cards.owners, ['all']);
assert.equal(cards.renders, 2);
assert.match(goneHtml, /<option value="all" selected>All</);
assert.match(goneHtml, /staging\.a/, 'the list this browser left open is open again');

// --- Wiring ---------------------------------------------------------------------------------------

const app = read('app.js');
assert.match(app, /async function renderDashboard\(\) \{\s*return window\.DataOverview\.render\(\);\s*\}/,
    'the dashboard is the overview and nothing else');
assert.match(app, /if \(page === "dashboard"\) \{\s*window\.DataOverview\.bind\(\);/);
assert.match(app, /window\.DataOverview\?\.dispose\(\);/);
assert.match(app, /if \(\["dashboard", "flows", "users"\]\.includes\(currentPage\)\) navigate\(currentPage\);/,
    'once someone says who they are, the dashboard opens again on what is theirs');
assert.match(app, /function _flowShowFailed\(owner, reports = false\) \{/, 'the Flows list takes the hand-over from the failed-Flows number');
assert.match(app, /if \(window\._flowOpenMatches\) \{[^}]*for \(const flow of _flowVisibleFlows\(\)\) opened\.add\(_flowSourceGroup\(flow\)\);/s,
    'and opens every source that holds one of them');

console.log('dashboard overview: ok');
