// The dashboard's top part: the numbers, the tables and materialized views with
// their two dates, what is marked, and how the list is read again.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = name => fs.readFileSync(new URL(`../app/static/${name}`, import.meta.url), 'utf8');
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'}[char]));
const settle = async () => { for (let turn = 0; turn < 12; turn++) await Promise.resolve(); };

const requests = [], timers = [];
const request = (method, url) => new Promise((resolve, reject) => requests.push({method, url, resolve, reject}));
const take = (method, url) => {
    const index = requests.findIndex(item => item.method === method && item.url === url);
    assert.ok(index >= 0, `${method} ${url} was asked for; pending: ${requests.map(item => `${item.method} ${item.url}`).join(', ') || 'none'}`);
    return requests.splice(index, 1)[0];
};
function node(extra = {}) {
    return {innerHTML: '', textContent: '', hidden: false, disabled: false, dataset: {}, listeners: {},
            addEventListener(type, fn) { this.listeners[type] = fn; }, scrollIntoView() { this.scrolled = true; }, ...extra};
}
const elements = {};
for (const id of ['ov-tiles', 'ov-objects', 'ov-table', 'ov-notes', 'ov-checked', 'ov-refresh', 'ov-search', 'ov-kind', 'ov-owner', 'data-issues']) elements[id] = node();
const documentStub = {hidden: false, activeElement: null, getElementById: id => elements[id] || null};
const cards = {counts: {open: 5, wrong: 1, closed: 0}, bound: null, shown: [], disposed: 0, owner: 'all', owners: [], renders: 0};
const location = {hash: ''};
const context = {
    window: {_currentUser: {person_id: 2}, DataValidation: {
        render: async () => { cards.renders += 1; return '<section id="data-issues">cards</section>'; }, counts: () => cards.counts,
        owner: () => cards.owner, setOwner: async value => { cards.owner = value; cards.owners.push(value); },
        bind: changed => { cards.bound = changed; }, show: view => cards.shown.push(view), dispose: () => { cards.disposed += 1; },
    }},
    document: documentStub, location, esc, Intl, Date, Number, String, Boolean, Math, Promise,
    setTimeout: (fn, delay) => timers.push({fn, delay}), clearTimeout: id => { if (id) timers[id - 1] = null; },
    api: url => request('GET', url), apiPost: url => request('POST', url),
};
vm.createContext(context);
vm.runInContext(read('data_overview.js'), context);
const page = context.window.DataOverview;
const {tilesHtml, tableHtml, rowHtml, rows, noteHtml, ownerHtml, ago, shown, state} = page._test;

const item = (name, extra = {}) => ({name, database: 'analytics', kind: 'table', last_refreshed: '2026-12-14T03:10:00Z',
    refreshed_from: 'Last write PostgreSQL reported at the latest freshness check', data_up_to: '2026-12-13',
    flow_id: null, flow_name: null, flow_failed: false, issues: 0, owner_ids: [], ...extra});
const people = [{id: 1, name: 'Ana Costa'}, {id: 2, name: 'Omar <Haddad>'}, {id: 3, name: 'Sara Nasser'}];
const data = (items, extra = {}) => ({
    people,
    failed_flows: {count: 0, flows: []},
    objects: {items, checked_at: '2026-12-14T06:00:00Z', up_to_configured: true, up_to_error: null, up_to_read_at: '2026-12-14T06:30:00Z'},
    ...extra,
});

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
const tiles = tilesHtml(failing, {open: 5, wrong: 0});
assert.match(tiles, /class="ov-tile ov-bad" data-tile="flows"><strong>4<\/strong><span>Failed Flows in production<\/span><small>A, B &lt;b&gt;, C \+1<\/small>/);
assert.match(tiles, /class="ov-tile ov-bad" data-tile="issues"><strong>5<\/strong><span>Data issues to review<\/span><\/button>/);
assert.match(tiles, /class="ov-tile" data-tile="wrong"><strong>0<\/strong>/, 'zero is not red');
assert.doesNotMatch(tilesHtml({failed_flows: {count: 0, flows: []}}, {open: 0, wrong: 0}), /ov-bad|<small>/);

// --- A row ---------------------------------------------------------------------------------

const plain = rowHtml(item('staging.sales_<raw>'));
assert.match(plain, /<tr class="">\s*<td class="ov-name">staging\.sales_&lt;raw&gt;<\/td>\s*<td><span class="ov-kind">Table<\/span><\/td>/);
assert.match(plain, /14 Dec, 07:10<span class="ov-age" title="Last write PostgreSQL reported at the latest freshness check">/);
assert.match(plain, /<td>13 Dec 2026<\/td>/);
assert.match(rowHtml(item('reporting.mv', {kind: 'view'})), /class="ov-kind ov-mv">Materialized view</);
const unknown = rowHtml(item('staging.new', {last_refreshed: null, data_up_to: null, kind: 'other'}));
assert.equal((unknown.match(/Not known/g) || []).length, 2, 'a missing date says so instead of leaving a gap');
assert.doesNotMatch(unknown, /ov-kind/);
const marked = rowHtml(item('staging.orders', {flow_name: 'Orders', flow_failed: true, issues: 2}));
assert.match(marked, /<tr class="ov-flagged">/);
assert.match(marked, /<td>Orders<\/td>\s*<td><\/td>\s*<td><span class="ov-flag">Flow failed · 2 data issues<\/span>/, 'what is wrong is written, not only coloured');
assert.match(rowHtml(item('x', {issues: 1})), /1 data issue</);

// --- Order, search and type ------------------------------------------------------------------

const list = [
    item('staging.b', {last_refreshed: '2026-12-10T00:00:00Z', data_up_to: '2026-12-09'}),
    item('staging.a', {last_refreshed: null, data_up_to: null}),
    item('reporting.mv_c', {kind: 'view', last_refreshed: '2026-12-14T00:00:00Z', flow_name: 'Orders', issues: 1}),
    item('staging.d', {last_refreshed: '2026-12-12T00:00:00Z', flow_failed: true, flow_name: 'Stock'}),
];
const names = () => rows({items: [...list]}).map(entry => entry.name);
assert.deepEqual(names(), ['reporting.mv_c', 'staging.d', 'staging.a', 'staging.b'], 'what is marked comes first, then by name');
Object.assign(state, {sort: 'refreshed', down: false});
assert.deepEqual(names(), ['staging.b', 'staging.d', 'reporting.mv_c', 'staging.a'], 'oldest first, unknown last');
state.down = true;
assert.deepEqual(names(), ['reporting.mv_c', 'staging.d', 'staging.b', 'staging.a'], 'unknown stays last when the order is reversed');
Object.assign(state, {sort: 'flag', down: false, text: 'ORD'});
assert.deepEqual(names(), ['reporting.mv_c'], 'the search also finds a table by its Flow');
Object.assign(state, {text: '', kind: 'view'});
assert.deepEqual(names(), ['reporting.mv_c']);
state.kind = 'all';
assert.match(tableHtml({items: [...list]}), /data-sort="refreshed">Last refreshed<.*data-sort="up_to">Data up to</s);
state.text = 'nothing like this';
assert.match(tableHtml({items: [...list]}), /Nothing matches\./);
state.text = '';
assert.match(tableHtml({items: []}), /No table or materialized view is known yet\./);

// --- Whose: the person using this browser, someone else, everything, or what nobody owns ------------

assert.match(ownerHtml(people), /^<label class="ov-owner">Owner <select id="ov-owner"><option value="2">Omar &lt;Haddad&gt; \(you\)<\/option><option value="all" selected>All<\/option><option value="1">Ana Costa<\/option><option value="3">Sara Nasser<\/option><option value="none">No owner<\/option><\/select><\/label>$/,
    'the person using this browser comes first, then All, the others, and No owner');
cards.owner = '2';
assert.match(ownerHtml(people), /<option value="2" selected>Omar &lt;Haddad&gt; \(you\)</);
context.window._currentUser = {person_id: null};
assert.match(ownerHtml(people), /^<label class="ov-owner">Owner <select id="ov-owner"><option value="all">All<\/option><option value="1">Ana Costa</, 'nobody chosen on this browser: no "you"');
context.window._currentUser = {person_id: 2};

const owned = [
    item('staging.mine', {owner_ids: [2], flow_name: 'Orders'}),
    item('staging.theirs', {owner_ids: [1]}),
    item('reporting.mv_shared', {kind: 'view', owner_ids: [1, 2]}),
    item('staging.nobody'),
];
state.data = data(owned);
const whose = () => rows({items: [...owned]}).map(entry => entry.name);
assert.deepEqual(whose(), ['reporting.mv_shared', 'staging.mine'], 'a view built on two people\'s tables is in both lists');
cards.owner = '1';
assert.deepEqual(whose(), ['reporting.mv_shared', 'staging.theirs']);
cards.owner = 'none';
assert.deepEqual(whose(), ['staging.nobody']);
cards.owner = 'all';
assert.equal(whose().length, 4);
assert.match(rowHtml(owned[2]), /<td>Ana Costa, Omar &lt;Haddad&gt;<\/td>/, 'the Owner column names them');
assert.match(tableHtml({items: [...owned]}), /data-sort="owner" title="A table belongs to the owner of the Flow that loads it, a materialized view to the owners of the tables it reads\.">Owner</);
state.sort = 'owner';
assert.deepEqual(whose(), ['staging.theirs', 'reporting.mv_shared', 'staging.mine', 'staging.nobody'], 'by owner, unowned last');
state.sort = 'flag';

const failedFor = {failed_flows: {count: 3, flows: [{id: 1, name: 'Mine', owner_id: 2}, {id: 2, name: 'Theirs', owner_id: 1}, {id: 3, name: 'Unowned', owner_id: null}]}};
cards.owner = '2';
assert.match(tilesHtml(failedFor, {open: 1, wrong: 0}), /data-tile="flows"><strong>1<\/strong><span>Failed Flows in production<\/span><small>Mine<\/small>/, 'only this owner\'s failed Flows are counted');
cards.owner = 'none';
assert.match(tilesHtml(failedFor, {open: 0, wrong: 0}), /<strong>1<\/strong><span>Failed Flows in production<\/span><small>Unowned</);
cards.owner = 'all';
assert.match(tilesHtml(failedFor, {open: 0, wrong: 0}), /<strong>3<\/strong>/);

// Someone with nothing: the page says so, says what "belongs" means, and offers everything.
cards.owner = '3';
const nothing = tableHtml({items: [...owned]});
assert.match(nothing, /^<div class="empty-state">No table or materialized view belongs to Sara Nasser\. A table belongs to the owner of the Flow that loads it.* <button type="button" class="btn-sm btn-outline" data-owner="all">Show all<\/button><\/div>$/);
cards.owner = 'none';
assert.match(tableHtml({items: [owned[0]]}), /Every table and materialized view has an owner\..*data-owner="all">Show all</);
cards.owner = 'all';
state.data = null;

// --- The line under the heading ----------------------------------------------------------------

assert.equal(noteHtml({up_to_configured: true, up_to_error: null}), '', 'nothing to say when all is well');
assert.match(noteHtml({up_to_configured: false, up_to_error: null}), /Data up to needs the super view script: <a href="#settings\/freshness">/);
assert.match(noteHtml({up_to_configured: true, up_to_error: 'relation "x" does not exist'}), /ov-error">Data up to was not read\. relation &quot;x&quot; does not exist/);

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

// --- Opening, Read now, and following the cards ---------------------------------------------------

const rendering = page.render();
take('GET', '/api/overview').resolve(data([item('staging.a')], failing));
const html = await rendering;
assert.match(html, /<div class="ov-top"><label class="ov-owner">Owner <select id="ov-owner">.*<div class="ov-tiles" id="ov-tiles">.*<h2>Tables and materialized views<\/h2>.*<section id="data-issues">cards<\/section>/s,
    'whose, the numbers, then tables and views, then the data issue cards');
assert.doesNotMatch(html, /<h1|<p /, 'no title block and no explanatory paragraph');
assert.match(html, /Last refreshed checked .* · data up to read /);
page.bind();
assert.equal(typeof cards.bound, 'function');
assert.deepEqual(timers.filter(Boolean).map(timer => timer.delay), [60000]);

const refresh = elements['ov-refresh'];
const press = () => elements['ov-objects'].listeners.click({target: {id: 'ov-refresh', closest: () => null}});
press();
press();
assert.equal(requests.filter(entry => entry.method === 'POST').length, 1, 'a second click while reading sends nothing');
assert.ok(refresh.disabled && refresh.textContent === 'Reading…');
take('POST', '/api/overview/refresh').resolve(data([item('staging.a', {data_up_to: '2026-12-14'})]));
await settle();
assert.match(elements['ov-table'].innerHTML, /14 Dec 2026/);
assert.ok(!refresh.disabled && refresh.textContent === 'Read now');
assert.match(elements['ov-tiles'].innerHTML, /data-tile="flows"><strong>0</, 'the numbers follow the same answer');

press();
take('POST', '/api/overview/refresh').reject(new Error('The server is busy.'));
await settle();
assert.match(elements['ov-notes'].innerHTML, /Not read\. The server is busy\./);
assert.ok(!refresh.disabled, 'the button works again after a refusal');
assert.match(elements['ov-table'].innerHTML, /14 Dec 2026/, 'the list stays as it was');

// A card was decided: the numbers follow at once and the table is read again once.
cards.counts = {open: 4, wrong: 1, closed: 1};
cards.bound();
assert.match(elements['ov-tiles'].innerHTML, /data-tile="issues"><strong>4</);
take('GET', '/api/overview').resolve(data([item('staging.a', {issues: 0})]));
await settle();
cards.bound();
assert.equal(requests.length, 0, 'nothing is read again when the count did not move');

// Another owner: the numbers and the table follow at once, and the cards are told.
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
    assert.match(elements['ov-table'].innerHTML, /No table or materialized view belongs to Sara Nasser\./);
    // "Show all" in that message does what the box does, and the box says so.
    elements['ov-objects'].listeners.click({target: {id: '', closest: selector => selector === '[data-owner]' ? {dataset: {owner: 'all'}} : null}});
    assert.equal(cards.owner, 'all');
    assert.equal(elements['ov-owner'].value, 'all');
    assert.match(elements['ov-table'].innerHTML, /staging\.theirs/);
    assert.equal(requests.length, 0, 'the choice is applied to what is already loaded');
}

// Sorting from a column heading.
elements['ov-objects'].listeners.click({target: {id: '', closest: selector => selector === '[data-sort]' ? {dataset: {sort: 'up_to'}} : null}});
assert.match(elements['ov-table'].innerHTML, /Data up to ↑/);
elements['ov-objects'].listeners.click({target: {id: '', closest: selector => selector === '[data-sort]' ? {dataset: {sort: 'up_to'}} : null}});
assert.match(elements['ov-table'].innerHTML, /Data up to ↓/);

// The numbers lead somewhere.
const tile = name => elements['ov-tiles'].listeners.click({target: {closest: () => ({dataset: {tile: name}})}});
tile('flows');
assert.equal(location.hash, '#flows');
tile('wrong');
assert.deepEqual(cards.shown, ['wrong']);
assert.ok(elements['data-issues'].scrolled);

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
assert.equal(elements['ov-table'].innerHTML, 'as typed', 'the list is not replaced under the search box in use');
documentStub.activeElement = null;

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
assert.match(goneHtml, /staging\.a/);

// --- Wiring ---------------------------------------------------------------------------------------

const app = read('app.js');
assert.match(app, /async function renderDashboard\(\) \{\s*const \[overview, reports\] = await Promise\.all\(\[window\.DataOverview\.render\(\), renderReportsOverview\(\)\]\);/);
assert.match(app, /if \(page === "dashboard"\) \{\s*window\.DataOverview\.bind\(\);/);
assert.match(app, /window\.DataOverview\?\.dispose\(\);/);
assert.match(app, /if \(\["dashboard", "flows", "users"\]\.includes\(currentPage\)\) navigate\(currentPage\);/,
    'once someone says who they are, the dashboard opens again on what is theirs');

console.log('dashboard overview: ok');
