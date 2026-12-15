// The Data validation page: each issue states what looks wrong, a decision is sent
// once and the card leaves the list, a refused decision keeps the card, and the
// list follows new issues without moving under a click in progress.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = name => fs.readFileSync(new URL(`../app/static/${name}`, import.meta.url), 'utf8');
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'}[char]));
const settle = async () => { for (let turn = 0; turn < 12; turn++) await Promise.resolve(); };

// Requests and timers wait until the test lets them go.
const requests = [], timers = [], toasts = [], stored = {};
const request = (method, url, body) => new Promise((resolve, reject) => requests.push({method, url, body, resolve, reject}));
const take = (method, url) => {
    const index = requests.findIndex(item => item.method === method && item.url === url);
    assert.ok(index >= 0, `${method} ${url} was asked for; pending: ${requests.map(item => `${item.method} ${item.url}`).join(', ') || 'none'}`);
    return requests.splice(index, 1)[0];
};

// A stand-in for the few elements the page touches.
function node(extra = {}) {
    return {innerHTML: '', textContent: '', hidden: false, disabled: false, dataset: {}, classes: new Set(),
            classList: {add(name) { this.owner.classes.add(name); }, remove(name) { this.owner.classes.delete(name); }, owner: null},
            listeners: {}, addEventListener(type, fn) { this.listeners[type] = fn; }, ...extra};
}
const elements = {};
for (const id of ['dv-list', 'dv-tabs', 'dv-owner', 'dv-notice', 'nav-validation-count']) elements[id] = node();
const pageNode = node();
const documentStub = {
    hidden: false, activeElement: null,
    getElementById: id => elements[id] || null,
    querySelector: selector => selector === '.dv-page' ? pageNode : null,
    addEventListener() {},
};
const context = {
    window: {}, document: documentStub, esc, Intl, Date, Number, String, Set, encodeURIComponent, navigator: {clipboard: {writeText: async text => { stored.clipboard = text; }}},
    localStorage: {getItem: key => stored[key] ?? null, setItem: (key, value) => { stored[key] = value; }},
    setTimeout: (fn, delay) => timers.push({fn, delay}), clearTimeout: id => { if (id) timers[id - 1] = null; }, setInterval: () => 0,
    api: url => request('GET', url),
    apiPost: url => request('POST', url),
    apiPostJson: (url, body) => request('POST', url, body),
    toast: text => toasts.push(text),
};
vm.createContext(context);
vm.runInContext(read('data_validation.js'), context);
const page = context.window.DataValidation;
const {issueHtml, reasonHtml, time, state} = page._test;

const issue = (id, extra = {}) => ({
    id, flow_id: id, flow_name: `Flow ${id}`, owner_name: 'Ana Costa', run_id: 40 + id, status: 'open', seen_count: 1,
    title: 'Suspiciously small download', reason: 'sales_W17.csv is 100 KB. The other 49 downloads in this run are 200 MB.',
    mark: 'sales_W17.csv is 100 KB', run_at: '2026-12-14T05:12:00',
    folders: [{label: 'Downloads', path: '\\\\share\\Flows\\Sales\\runs\\current'}],
    query: {database: 'analytics', table: 'staging.sales_raw', text: 'SELECT COUNT(*) AS rows FROM "staging"."sales_raw";'}, ...extra,
});
const listing = (issues, counts = {}) => ({issues, counts: {open: issues.length, wrong: 0, closed: 0, ...counts},
    owners: [{id: 1, name: 'Ana Costa', open: issues.length}, {id: null, name: null, open: 0}], runs_checked: 12});

// A card stand-in that the click handler can act on.
function card(id) {
    const error = node(), buttons = [node(), node()];
    const self = node({dataset: {id: String(id)}, error, buttons,
        querySelector: selector => selector === '.dv-error' ? error : selector === '.dv-query pre' ? {textContent: 'SELECT 1;'} : null,
        querySelectorAll: () => buttons});
    self.classList.owner = self;
    return self;
}
const click = (cardNode, what) => pageNode.listeners.click({target: {
    id: what.id || '',
    closest: selector => selector === '.dv-issue' ? cardNode
        : selector === '[data-decision]' && what.decision ? {dataset: {decision: what.decision}}
        : selector === '[data-view]' && what.view ? {dataset: {view: what.view}}
        : selector === '[data-folder]' && what.folder !== undefined ? {dataset: {folder: String(what.folder)}}
        : selector === '[data-copy-query]' && what.copy ? {} : null,
}});

// --- What a card says ---------------------------------------------------------------

const html = issueHtml(issue(7));
assert.match(html, /<h2>Suspiciously small download<\/h2>/);
assert.match(html, /<mark>sales_W17\.csv is 100 KB<\/mark>\. The other 49 downloads in this run are 200 MB\./, 'the words that state what looks wrong are marked');
assert.match(html, /Flow 7 · Ana Costa · 14 Dec, 09:12/, 'Flow, owner and the run time in Dubai time');
assert.match(html, /data-folder="0"[^>]*>\\\\share\\Flows\\Sales\\runs\\current</, 'the folder is a link showing its path');
assert.match(html, /href="\/flow-runs\/47"/);
assert.match(html, /<pre>SELECT COUNT\(\*\) AS rows FROM &quot;staging&quot;\.&quot;sales_raw&quot;;<\/pre>/);
assert.match(html, /data-decision="accept">Accept<.*data-decision="wrong">Wrong</s);
assert.doesNotMatch(issueHtml(issue(8, {query: null})), /dv-query/, 'no query block for a Flow that loads no table');
assert.match(issueHtml(issue(9, {owner_name: null, seen_count: 3})), /Flow 9 · No owner · 14 Dec, 09:12 · 3 runs/);
assert.equal(reasonHtml({reason: 'A <b> & more', mark: 'not in it'}), 'A &lt;b&gt; &amp; more', 'a reason is text, never markup');
assert.equal(reasonHtml({reason: 'x <i>y</i> z', mark: '<i>y</i>'}), 'x <mark>&lt;i&gt;y&lt;/i&gt;</mark> z');
assert.equal(time('2026-12-14T20:30:00'), '15 Dec, 00:30', 'stored UTC is shown in Dubai time');
assert.equal(time(''), '');
const wrong = issueHtml(issue(3, {status: 'wrong', decided_by: 'Omar Haddad', decided_at: '2026-12-14T06:00:00'}));
assert.match(wrong, /Wrong · Omar Haddad · 14 Dec, 10:00/);
assert.match(wrong, /data-decision="reopen">Back to review<.*data-decision="fixed">Fixed</s);
assert.match(issueHtml(issue(4, {status: 'accepted', decided_by: 'Ana Costa', decided_at: '2026-12-14T06:00:00'})), /Accepted · Ana Costa.*data-decision="reopen">Reopen</s);

// --- Opening the page ---------------------------------------------------------------

stored['dv-owner'] = '1';
const rendering = page.render();
take('GET', '/api/validation/issues?view=open&owner=1').resolve(listing([issue(1), issue(2)], {wrong: 1}));
const pageHtml = await rendering;
assert.match(pageHtml, /<h1>Data validation<\/h1>/);
assert.doesNotMatch(pageHtml, /subtitle/, 'no subtitle under the title');
assert.match(pageHtml, /<option value="1" selected>Ana Costa \(2\)<\/option>/, 'the remembered owner is selected');
assert.match(pageHtml, /<option value="none">No owner \(0\)<\/option>/);
assert.match(pageHtml, /aria-selected="true" data-view="open">To review <span class="dv-count">2<\/span>/);
assert.match(pageHtml, /data-view="wrong">Wrong <span class="dv-count">1<\/span>/);
page.bind();
assert.equal(elements['nav-validation-count'].textContent, '2');
assert.equal(elements['nav-validation-count'].hidden, false);
assert.deepEqual(timers.filter(Boolean).map(timer => timer.delay), [30000], 'the list is asked for again every 30 seconds');

// --- Accept: one request, the card leaves, Undo is offered -------------------------------

const first = card(1);
click(first, {decision: 'accept'});
click(first, {decision: 'accept'});
click(first, {decision: 'wrong'});
assert.equal(requests.length, 1, 'three quick clicks on one card send one decision');
assert.ok(first.classes.has('dv-leaving') && first.buttons.every(button => button.disabled), 'the card dims and its buttons lock at once');
const sent = take('POST', '/api/validation/issues/1/decision');
assert.deepEqual(JSON.parse(JSON.stringify(sent.body)), {decision: 'accept'});

// While that decision is on its way, the 30-second reload does not redraw the list.
elements['dv-list'].innerHTML = 'as drawn';
timers[0].fn();
await settle();
assert.equal(requests.filter(item => item.method === 'GET').length, 0, 'no reload starts while a decision is on its way');

sent.resolve({});
await settle();
take('GET', '/api/validation/issues?view=open&owner=1').resolve(listing([issue(2)], {wrong: 1, closed: 1}));
await settle();
assert.match(elements['dv-notice'].innerHTML, /^Accepted: Suspiciously small download · Flow 1 <button[^>]*id="dv-undo">Undo<\/button>$/);
assert.doesNotMatch(elements['dv-list'].innerHTML, /data-id="1"/, 'the accepted card is gone');
assert.match(elements['dv-list'].innerHTML, /data-id="2"/);
assert.equal(elements['nav-validation-count'].textContent, '1');

// Undo puts it back in To review.
elements['dv-undo'] = node();
click(null, {id: 'dv-undo'});
assert.deepEqual(JSON.parse(JSON.stringify(take('POST', '/api/validation/issues/1/decision').body)), {decision: 'reopen'});
requests.length = 0;

// --- A refused decision keeps the card and says why ------------------------------------

const second = card(2);
click(second, {decision: 'wrong'});
take('POST', '/api/validation/issues/2/decision').reject(new Error('Ana Costa already decided this one. Reload the list.'));
await settle();
assert.equal(second.error.textContent, 'Not saved. Ana Costa already decided this one. Reload the list.');
assert.ok(!second.classes.has('dv-leaving') && second.buttons.every(button => !button.disabled), 'the card is usable again');
assert.equal(requests.length, 0, 'nothing is reloaded after a refusal');

// --- The list follows new issues, and is only redrawn when it changed ---------------------

const again = timers.findLast(timer => timer && timer.delay === 30000);
elements['dv-list'].innerHTML = 'untouched';
again.fn();
take('GET', '/api/validation/issues?view=open&owner=1').resolve(listing([issue(2)], {wrong: 1, closed: 1}));
await settle();
assert.equal(elements['dv-list'].innerHTML, 'untouched', 'the same list is not drawn again');
timers.findLast(timer => timer && timer.delay === 30000).fn();
take('GET', '/api/validation/issues?view=open&owner=1').resolve(listing([issue(5, {flow_name: 'New run'}), issue(2)], {wrong: 1, closed: 1}));
await settle();
assert.match(elements['dv-list'].innerHTML, /New run/, 'an issue from a run that just ended appears');
assert.equal(elements['nav-validation-count'].textContent, '2');

// A hidden tab does not ask.
documentStub.hidden = true;
timers.findLast(timer => timer && timer.delay === 30000).fn();
await settle();
assert.equal(requests.length, 0, 'a hidden tab does not poll');
documentStub.hidden = false;

// --- Tabs, owner filter, folder and query ------------------------------------------------

click(null, {view: 'wrong'});
take('GET', '/api/validation/issues?view=wrong&owner=1').resolve(listing([], {open: 2, wrong: 0}));
await settle();
assert.match(elements['dv-list'].innerHTML, /Nothing is marked wrong\./);
assert.match(elements['dv-tabs'].innerHTML, /aria-selected="true" data-view="wrong"/);

elements['dv-owner'].listeners.change({target: {value: 'all'}});
assert.equal(stored['dv-owner'], 'all', 'the owner choice is remembered');
// An answer for a view the person has already left is dropped.
const stale = take('GET', '/api/validation/issues?view=wrong');
click(null, {view: 'open'});
take('GET', '/api/validation/issues?view=open').resolve(listing([], {open: 0}));
await settle();
stale.resolve(listing([issue(99)]));
await settle();
assert.doesNotMatch(elements['dv-list'].innerHTML, /data-id="99"/);
assert.match(elements['dv-list'].innerHTML, /Nothing to review\. Each Flow run is checked when it succeeds\./);
assert.equal(elements['nav-validation-count'].hidden, true, 'no count beside the menu entry when nothing waits');

const third = card(2);
click(third, {folder: 0});
take('POST', '/api/validation/issues/2/folders/0/open').resolve({opened: false, path: 'D:\\Flows\\Sales'});
await settle();
assert.equal(stored.clipboard, 'D:\\Flows\\Sales', 'another computer gets the path on its clipboard');
assert.equal(toasts.at(-1), 'Path copied. Paste it into File Explorer.');
click(third, {folder: 0});
take('POST', '/api/validation/issues/2/folders/0/open').resolve({opened: true, path: 'D:\\Flows\\Sales'});
await settle();
assert.equal(toasts.at(-1), 'Folder opened on this PC.');
click(third, {copy: true});
await settle();
assert.equal(stored.clipboard, 'SELECT 1;');
assert.equal(toasts.at(-1), 'Query copied.');

// --- Leaving the page stops the reload -----------------------------------------------------

page.dispose();
assert.equal(timers.filter(Boolean).length, 0, 'no timer is left after leaving the page');

// --- The page is wired into the app ---------------------------------------------------------

const app = read('app.js'), index = read('index.html');
assert.match(app, /validation: \(\) => window\.DataValidation\.render\(\)/);
assert.match(app, /if \(page === "validation"\) window\.DataValidation\.bind\(\);/);
assert.match(app, /window\.DataValidation\?\.dispose\(\);/);
assert.match(index, /<a href="#validation" data-page="validation"[^>]*>\s*<span>Data validation<\/span>\s*<span class="nav-count" id="nav-validation-count" hidden><\/span>/);
assert.ok(index.indexOf('data_validation.js') < index.indexOf('/static/app.js'), 'the page script loads before app.js binds pages');

console.log('data validation page: ok');
