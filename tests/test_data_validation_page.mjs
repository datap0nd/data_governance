// The data issue cards on the dashboard: each card pictures and states what looks
// wrong; "Valid issue" sends it to To fix, "Invalid issue" and "Fixed" are taken
// with a few words; a decision is sent once and the card leaves, a refused one
// keeps the card and what was written, and the cards follow new issues without
// moving under a click or under a comment being written.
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
for (const id of ['dv-list', 'dv-tabs', 'dv-notice', 'nav-validation-count']) elements[id] = node();
const pageNode = node();
const cards = {};
const documentStub = {
    hidden: false, activeElement: null,
    getElementById: id => elements[id] || null,
    querySelector: selector => selector === '.dv-page' ? pageNode : cards[(selector.match(/^\.dv-issue\[data-id="(\d+)"\]$/) || [])[1]] || null,
    addEventListener() {},
};
const context = {
    window: {_currentUser: {person_id: 1}, _currentUserReady: Promise.resolve()}, document: documentStub, esc, Intl, Date, Number, String, Set, encodeURIComponent, navigator: {clipboard: {writeText: async text => { stored.clipboard = text; }}},
    sessionStorage: {getItem: key => stored[key] ?? null, setItem: (key, value) => { stored[key] = value; }},
    setTimeout: (fn, delay) => timers.push({fn, delay}), clearTimeout: id => { if (id) timers[id - 1] = null; }, setInterval: () => 0,
    api: url => request('GET', url),
    apiPost: url => request('POST', url),
    apiPostJson: (url, body) => request('POST', url, body),
    toast: text => toasts.push(text),
};
vm.createContext(context);
vm.runInContext(read('data_validation.js'), context);
const page = context.window.DataValidation;
const {issueHtml, reasonHtml, visualHtml, invalidText, time, state} = page._test;

const issue = (id, extra = {}) => ({
    id, flow_id: id, flow_name: `Flow ${id}`, owner_name: 'Ana Costa', run_id: 40 + id, status: 'open', seen_count: 1,
    title: 'Suspiciously small download', reason: 'sales_W17.csv is 100 KB. The other 49 downloads in this run are 200 MB.',
    mark: 'sales_W17.csv is 100 KB', run_at: '2026-12-14T05:12:00',
    folders: [{label: 'Downloads', path: '\\\\share\\Flows\\Sales\\runs\\current'}],
    query: {database: 'analytics', table: 'staging.sales_raw', text: 'SELECT COUNT(*) AS rows FROM "staging"."sales_raw";'}, ...extra,
});
const listing = (issues, counts = {}) => ({issues, counts: {open: issues.length, wrong: 0, fixed: 0, invalid: 0, fixed_recently: 0, ...counts},
    owners: [{id: 1, name: 'Ana Costa', open: issues.length}, {id: null, name: null, open: 0}], runs_checked: 12});

// A card stand-in that the click handler can act on.
function card(id) {
    const error = node(), buttons = [node(), node()], textarea = node({value: '', focused: 0, focus() { this.focused += 1; }});
    buttons[0].focus = () => {};
    const self = node({dataset: {id: String(id)}, error, buttons, textarea, outerHTML: '',
        querySelector: selector => selector === '.dv-error' ? error : selector === 'textarea' ? textarea
            : selector === '[data-decision]' ? buttons[0] : null,
        querySelectorAll: () => [...buttons, textarea]});
    self.classList.owner = self;
    cards[id] = self;
    return self;
}
// The comment form of a card, as the submit and input handlers meet it.
const form = (cardNode, decision) => ({dataset: {ask: decision}, querySelector: selector => selector === 'textarea' ? cardNode.textarea : null,
    closest: selector => selector === '.dv-issue' ? cardNode : null});
const write = (cardNode, decision, text) => {
    cardNode.textarea.value = text;
    pageNode.listeners.input({target: {value: text, closest: selector => selector === '.dv-ask' ? form(cardNode, decision) : null}});
};
const submit = (cardNode, decision) => {
    let prevented = false;
    pageNode.listeners.submit({preventDefault() { prevented = true; }, target: {closest: selector => selector === '.dv-ask' ? form(cardNode, decision) : null}});
    assert.ok(prevented, 'the form never leaves the page');
};
const click = (cardNode, what) => pageNode.listeners.click({target: {
    id: what.id || '',
    closest: selector => selector === '.dv-issue' ? cardNode
        : selector === '[data-cancel]' && what.cancel ? {}
        : selector === '[data-decision]' && what.decision ? {dataset: {decision: what.decision}}
        : selector === '[data-view]' && what.view ? {dataset: {view: what.view}}
        : selector === '[data-folder]' && what.folder !== undefined ? {dataset: {folder: String(what.folder)}}
        : selector === '[data-copy-query]' && what.copy ? {} : null,
}});

// --- What a card says ---------------------------------------------------------------

const html = issueHtml(issue(7));
assert.match(html, /<h3>Suspiciously small download<\/h3>\s*<div class="dv-flow">Flow 7<\/div>\s*<div class="dv-meta">Ana Costa · 14 Dec, 09:12<\/div>/,
    'what is wrong, then the Flow, then owner and the run time in Dubai time');
assert.match(html, /<mark>sales_W17\.csv is 100 KB<\/mark>\. The other 49 downloads in this run are 200 MB\./, 'the words that state what looks wrong are marked');
assert.match(html, /class="dv-chip" data-folder="0" title="\\\\share\\Flows\\Sales\\runs\\current">Downloads</, 'a folder is one button named for what it holds');
assert.match(html, /class="dv-chip" href="\/flow-runs\/47"[^>]*>Run log</);
assert.match(html, /data-copy-query title="SELECT COUNT\(\*\) AS rows FROM &quot;staging&quot;\.&quot;sales_raw&quot;;">Copy SQL · staging\.sales_raw</);
assert.match(html, /class="dv-buttons"><button[^>]*class="dv-no" data-decision="invalid">Invalid issue<.*class="dv-yes" data-decision="valid">Valid issue</s,
    'the check was wrong on the left, a real issue on the right');
assert.doesNotMatch(html, /dv-ask|dv-comment|dv-decided/, 'nothing to write and nothing decided on a card still to review');
assert.doesNotMatch(issueHtml(issue(8, {query: null})), /data-copy-query/, 'no query button for a Flow that loads no table');
assert.match(issueHtml(issue(9, {owner_name: null, seen_count: 3})), /No owner · 14 Dec, 09:12 · 3 runs/);

// The picture at the top: the suspect figure in red beside what it is compared with.
const bars = visualHtml({kind: 'bars', bars: [{label: 'sales_<W17>.csv', text: '100 KB', value: 102400, suspect: true},
                                               {label: 'The other 49', text: '200 MB', value: 209715200}]});
assert.match(bars, /dv-bar-row dv-suspect"><span class="dv-bar-label">sales_&lt;W17&gt;\.csv<\/span><span class="dv-bar-value">100 KB<.*width:1\.5%/s,
    'the suspect bar is drawn to scale, never thinner than a visible sliver');
assert.match(bars, /dv-bar-row"><span class="dv-bar-label">The other 49<.*200 MB.*width:100\.0%/s);
const runs = visualHtml({kind: 'runs', bars: [{label: '2026-12-12T05:00:00', text: '480,000 rows', value: 480000},
    {label: '2026-12-13T05:00:00', text: '510,000 rows', value: 510000}, {label: 'This run', text: '12,408 rows', value: 12408, suspect: true}]});
assert.equal((runs.match(/class="dv-column[ "]/g) || []).length, 3, 'one column for each run, this run last');
assert.match(runs, /dv-column dv-suspect" title="This run: 12,408 rows"><span style="height:2\.4%"/);
assert.match(runs, /title="12 Dec, 09:00: 480,000 rows"/);
assert.match(runs, /Last 2 runs<.*This run: 12,408 rows/s);
const count = visualHtml({kind: 'count', have: 5, usual: 6});
assert.match(count, /<strong>5<\/strong> of 6 files/);
assert.equal((count.match(/<span class="">/g) || []).length, 5);
assert.equal((count.match(/class="dv-missing"/g) || []).length, 1, 'the missing file is an empty box');
assert.doesNotMatch(visualHtml({kind: 'count', have: 180, usual: 200}), /dv-boxes/, 'many files are a number, not two hundred boxes');
assert.match(visualHtml({kind: 'same', names: ['a.csv', '<b>.csv'], more: 2}), /a\.csv<\/span><span class="dv-equals">=<\/span><span class="dv-file">&lt;b&gt;\.csv<\/span><span class="dv-more">\+2 more/);
assert.equal(visualHtml(null), '');
assert.match(issueHtml(issue(10, {visual: {kind: 'count', have: 1, usual: 2}})), /<article class="dv-issue" data-id="10">\s*<div class="dv-visual/, 'the picture is the top of the card');
assert.equal(reasonHtml({reason: 'A <b> & more', mark: 'not in it'}), 'A &lt;b&gt; &amp; more', 'a reason is text, never markup');
assert.equal(reasonHtml({reason: 'x <i>y</i> z', mark: '<i>y</i>'}), 'x <mark>&lt;i&gt;y&lt;/i&gt;</mark> z');
assert.equal(time('2026-12-14T20:30:00'), '15 Dec, 00:30', 'stored UTC is shown in Dubai time');
assert.equal(time(''), '');
const wrong = issueHtml(issue(3, {status: 'wrong', decided_by: 'Omar Haddad', decided_at: '2026-12-14T06:00:00'}));
assert.match(wrong, /Valid issue · Omar Haddad · 14 Dec, 10:00/);
assert.match(wrong, /data-decision="reopen">Back to review<.*data-decision="fixed">Fixed</s);
assert.doesNotMatch(wrong, /data-decision="invalid"|data-decision="valid"/);
const waiting = issueHtml(issue(3, {status: 'wrong', verification_pending: true}));
assert.match(waiting, /Verification pending.*Run the full Flow again/);
assert.match(waiting, /data-decision="reopen">Back to review<.*data-decision="fixed" disabled>Fixed</s);
const verified = issueHtml(issue(3, {status: 'wrong', verification_pending: false}));
assert.doesNotMatch(verified, /Verification pending/);
assert.match(verified, /data-decision="fixed">Fixed</);
assert.match(wrong, /data-folder="0".*Run log.*data-copy-query/s, 'a card to fix keeps the folder, the run log and the query to work with');
const invalid = issueHtml(issue(4, {status: 'accepted', decided_by: 'Ana Costa', decided_at: '2026-12-14T06:00:00', comment: 'Week 17 is a <short> week'}));
assert.match(invalid, /Invalid issue · Ana Costa · 14 Dec, 10:00<\/div><p class="dv-comment">Week 17 is a &lt;short&gt; week<\/p>.*data-decision="reopen">Reopen</s,
    'an invalid detection shows why a person said so');
const fixed = issueHtml(issue(6, {status: 'fixed', decided_by: 'Ana Costa', decided_at: '2026-12-14T06:00:00', comment: 'Downloaded week 17 again', fixed_run_id: 52}));
assert.match(fixed, /Fixed · Ana Costa · 14 Dec, 10:00 · clean in <a href="\/flow-runs\/52"[^>]*>run 52<\/a><\/div><p class="dv-comment">Downloaded week 17 again<\/p>/,
    'a fixed issue shows how, and the run that no longer showed it');
assert.equal(invalidText([issue(4, {check: 'small_file', comment: 'Week 17 is a short week', decided_by: 'Ana Costa', decided_at: '2026-12-14T06:00:00'}),
                          issue(5, {check: 'row_drop', title: 'Far fewer rows', reason: '12,408 rows; usually 480,000 to 510,000.', comment: ''})]),
    'Suspiciously small download | Flow 4 | check: small_file | run 44, 14 Dec, 09:12\n'
    + 'Detected: sales_W17.csv is 100 KB. The other 49 downloads in this run are 200 MB.\n'
    + 'Why invalid: Week 17 is a short week (Ana Costa, 14 Dec, 10:00)\n\n'
    + 'Far fewer rows | Flow 5 | check: row_drop | run 45, 14 Dec, 09:12\nDetected: 12,408 rows; usually 480,000 to 510,000.\nWhy invalid: (no comment)',
    'the invalid detections as text: what the check said and why a person disagreed');

// --- Opening the page ---------------------------------------------------------------

// Whose issues: the person using this browser, until another owner is chosen in this tab.
const identity = context.window._currentUser;
context.window._currentUser = {person_id: null};
page.refreshBadge();
await settle();
take('GET', '/api/validation/count').resolve({open: 7});
await settle();
assert.equal(elements['nav-validation-count'].textContent, '7', 'nobody chosen on this browser: everyone\'s issues');
stored['dashboard-owner'] = 'none';
context.window._currentUser = identity;
page.refreshBadge();
await settle();
take('GET', '/api/validation/count?owner=none').resolve({open: 0});
delete stored['dashboard-owner'];
page.refreshBadge();
await settle();
take('GET', '/api/validation/count?owner=1').resolve({open: 2});
await settle();
assert.equal(elements['nav-validation-count'].textContent, '2', 'the menu count is the count of the owner shown');

const rendering = page.render();
await settle();
take('GET', '/api/validation/issues?view=open&owner=1').resolve(listing([issue(1), issue(2)], {wrong: 1}));
const pageHtml = await rendering;
assert.match(pageHtml, /<section class="dv-page" id="data-issues">\s*<div class="dv-header"><h2>Data issues<\/h2>/);
assert.doesNotMatch(pageHtml, /<h1|subtitle|<p class="(?!dv-reason)/, 'a heading and the cards, no explanatory text');
assert.match(pageHtml, /<div class="dv-grid"><article class="dv-issue" data-id="1">/, 'the cards sit side by side in a grid');
assert.equal(page.owner(), '1', 'the cards open on the Flows of the person using this browser');
assert.doesNotMatch(pageHtml, /<select/, 'the Owner box is the dashboard\'s, not a second one here');
assert.match(pageHtml, /aria-selected="true" data-view="open">To review <span class="dv-count">2<\/span>/);
assert.match(pageHtml, /data-view="wrong">To fix <span class="dv-count">1<\/span>.*data-view="fixed">Fixed<\/button>.*data-view="invalid">Invalid<\/button>/s,
    'what waits is counted; what is closed is not');
let changes = 0;
page.bind(() => { changes += 1; });
assert.deepEqual(JSON.parse(JSON.stringify(page.counts())), {open: 2, wrong: 1, fixed: 0, invalid: 0, fixed_recently: 0});
assert.equal(elements['nav-validation-count'].textContent, '2');
assert.equal(elements['nav-validation-count'].hidden, false);
assert.deepEqual(timers.filter(Boolean).map(timer => timer.delay), [30000], 'the list is asked for again every 30 seconds');

// --- Valid issue: one request, the card leaves for To fix, Undo is offered -----------------

const first = card(1);
click(first, {decision: 'valid'});
click(first, {decision: 'valid'});
click(first, {decision: 'invalid'});
assert.equal(requests.length, 1, 'three quick clicks on one card send one decision');
assert.equal(state.asking, null, 'and no comment is asked for on a card whose decision is on its way');
assert.ok(first.classes.has('dv-leaving') && first.buttons.every(button => button.disabled), 'the card dims and its buttons lock at once');
const sent = take('POST', '/api/validation/issues/1/decision');
assert.deepEqual(JSON.parse(JSON.stringify(sent.body)), {decision: 'valid'});

// While that decision is on its way, the 30-second reload does not redraw the list.
elements['dv-list'].innerHTML = 'as drawn';
timers[0].fn();
await settle();
assert.equal(requests.filter(item => item.method === 'GET').length, 0, 'no reload starts while a decision is on its way');

sent.resolve({});
await settle();
take('GET', '/api/validation/issues?view=open&owner=1').resolve(listing([issue(2)], {wrong: 2}));
await settle();
assert.match(elements['dv-notice'].innerHTML, /^Valid issue, now in To fix: Suspiciously small download · Flow 1 <button[^>]*id="dv-undo">Undo<\/button>$/);
assert.doesNotMatch(elements['dv-list'].innerHTML, /data-id="1"/, 'the card has left To review');
assert.match(elements['dv-tabs'].innerHTML, /To fix <span class="dv-count">2</);
assert.ok(changes >= 1, 'the dashboard is told that the counts moved');
assert.match(elements['dv-list'].innerHTML, /data-id="2"/);
assert.equal(elements['nav-validation-count'].textContent, '1');

// Undo puts it back in To review.
elements['dv-undo'] = node();
click(null, {id: 'dv-undo'});
assert.deepEqual(JSON.parse(JSON.stringify(take('POST', '/api/validation/issues/1/decision').body)), {decision: 'reopen'});
requests.length = 0;

// --- A refused decision keeps the card and says why ------------------------------------

const second = card(2);
click(second, {decision: 'valid'});
take('POST', '/api/validation/issues/2/decision').reject(new Error('Ana Costa already decided this one. Reload the list.'));
await settle();
assert.equal(second.error.textContent, 'Not saved. Ana Costa already decided this one. Reload the list.');
assert.ok(!second.classes.has('dv-leaving') && second.buttons.every(button => !button.disabled), 'the card is usable again');
assert.equal(requests.length, 0, 'nothing is reloaded after a refusal');

// --- Invalid issue: a few words are asked for, and are required ---------------------------

click(second, {decision: 'invalid'});
assert.equal(requests.length, 0, 'nothing is sent until the reason is written');
assert.match(second.outerHTML, /<form class="dv-ask" data-ask="invalid" novalidate>\s*<label for="dv-ask-2">Why is this not an issue\?<\/label>\s*<textarea id="dv-ask-2"[^>]*maxlength="1000"[^>]*><\/textarea>/,
    'the buttons give way to one question and a box to answer it');
assert.match(second.outerHTML, /data-cancel>Cancel<\/button><button type="submit"[^>]*>Mark invalid</);
assert.doesNotMatch(second.outerHTML, /class="dv-buttons"/);
assert.equal(second.textarea.focused, 1, 'the box is ready to type in');

write(second, 'invalid', 'no');
submit(second, 'invalid');
assert.equal(second.error.textContent, 'Say in a few words why this is not an issue.');
assert.equal(requests.length, 0, 'two letters are not a reason: nothing is sent');

// While the words are written the list is not redrawn, and a redraw that has to happen keeps them.
write(second, 'invalid', '  Week 17 is a\n short   week ');
elements['dv-list'].innerHTML = 'as written in';
timers.findLast(timer => timer && timer.delay === 30000).fn();
take('GET', '/api/validation/issues?view=open&owner=1').resolve(listing([issue(8), issue(2)], {wrong: 2}));
await settle();
assert.equal(elements['dv-list'].innerHTML, 'as written in', 'a new issue does not move the card being answered');
assert.match(page._test.listHtml(state.data), /<textarea id="dv-ask-2"[^>]*>  Week 17 is a\n short   week <\/textarea>/, 'what was typed is drawn again with the card');

submit(second, 'invalid');
const reasoned = take('POST', '/api/validation/issues/2/decision');
assert.deepEqual(JSON.parse(JSON.stringify(reasoned.body)), {decision: 'invalid', comment: 'Week 17 is a short week'}, 'sent once, as one tidy line');
assert.ok(second.textarea.disabled, 'the box locks while it is saved');
submit(second, 'invalid');
assert.equal(requests.length, 0, 'a second Enter sends nothing more');
reasoned.reject(new Error('The server is restarting.'));
await settle();
assert.equal(second.error.textContent, 'Not saved. The server is restarting.');
assert.ok(!second.textarea.disabled && state.asking.text.includes('Week 17'), 'the words are still there to send again');
submit(second, 'invalid');
take('POST', '/api/validation/issues/2/decision').resolve({});
await settle();
take('GET', '/api/validation/issues?view=open&owner=1').resolve(listing([issue(8), issue(2)], {wrong: 2}));
await settle();
assert.equal(state.asking, null);
assert.match(elements['dv-notice'].innerHTML, /^Marked invalid: Suspiciously small download · Flow 2 <button/);

// Cancel puts the buttons back and sends nothing; a card decided elsewhere takes its unfinished comment with it.
const eighth = card(8);
click(eighth, {decision: 'invalid'});
assert.equal(state.asking.id, 8);
click(eighth, {cancel: true});
assert.equal(state.asking, null);
assert.match(eighth.outerHTML, /class="dv-buttons"/);
assert.equal(requests.length, 0);
// Something arrives while the words are written and is held back; after Cancel the very next read draws it,
// even though that read brings nothing newer.
click(eighth, {decision: 'invalid'});
elements['dv-list'].innerHTML = 'held back';
timers.findLast(timer => timer && timer.delay === 30000).fn();
take('GET', '/api/validation/issues?view=open&owner=1').resolve(listing([issue(11, {flow_name: 'Arrived meanwhile'}), issue(8), issue(2)], {wrong: 2}));
await settle();
assert.equal(elements['dv-list'].innerHTML, 'held back');
click(eighth, {cancel: true});
timers.findLast(timer => timer && timer.delay === 30000).fn();
take('GET', '/api/validation/issues?view=open&owner=1').resolve(listing([issue(11, {flow_name: 'Arrived meanwhile'}), issue(8), issue(2)], {wrong: 2}));
await settle();
assert.match(elements['dv-list'].innerHTML, /Arrived meanwhile/, 'what was held back is drawn once the comment is put away');
timers.findLast(timer => timer && timer.delay === 30000).fn();
take('GET', '/api/validation/issues?view=open&owner=1').resolve(listing([issue(8), issue(2)], {wrong: 2}));
await settle();
click(eighth, {decision: 'invalid'});
timers.findLast(timer => timer && timer.delay === 30000).fn();
take('GET', '/api/validation/issues?view=open&owner=1').resolve(listing([issue(2)], {wrong: 2}));
await settle();
assert.equal(state.asking, null, 'the card is gone, and so is the question');
assert.match(elements['dv-list'].innerHTML, /data-id="2"/);
assert.doesNotMatch(elements['dv-list'].innerHTML, /data-id="8"|dv-ask/);

// --- The list follows new issues, and is only redrawn when it changed ---------------------

const again = timers.findLast(timer => timer && timer.delay === 30000);
elements['dv-list'].innerHTML = 'untouched';
again.fn();
take('GET', '/api/validation/issues?view=open&owner=1').resolve(listing([issue(2)], {wrong: 2}));
await settle();
assert.equal(elements['dv-list'].innerHTML, 'untouched', 'the same list is not drawn again');
timers.findLast(timer => timer && timer.delay === 30000).fn();
take('GET', '/api/validation/issues?view=open&owner=1').resolve(listing([issue(5, {flow_name: 'New run'}), issue(2)], {wrong: 2}));
await settle();
assert.match(elements['dv-list'].innerHTML, /New run/, 'an issue from a run that just ended appears');
assert.equal(elements['nav-validation-count'].textContent, '2');

// The query of a card on screen goes to the clipboard.
click(card(2), {copy: true});
await settle();
assert.equal(stored.clipboard, 'SELECT COUNT(*) AS rows FROM "staging"."sales_raw";');
assert.equal(toasts.at(-1), 'Query copied.');

// A hidden tab does not ask.
documentStub.hidden = true;
timers.findLast(timer => timer && timer.delay === 30000).fn();
await settle();
assert.equal(requests.length, 0, 'a hidden tab does not poll');
documentStub.hidden = false;

// --- Tabs, owner filter, folder and query ------------------------------------------------

// --- To fix: Fixed needs how, and a run of the Flow that no longer shows it ----------------

click(null, {view: 'wrong'});
take('GET', '/api/validation/issues?view=wrong&owner=1').resolve(listing([issue(1, {status: 'wrong', decided_by: 'Ana Costa', decided_at: '2026-12-14T06:00:00'})], {open: 2, wrong: 1}));
await settle();
assert.match(elements['dv-tabs'].innerHTML, /aria-selected="true" data-view="wrong"/);
const fixing = card(1);
click(fixing, {decision: 'fixed'});
assert.match(fixing.outerHTML, /data-ask="fixed"[^>]*>\s*<label for="dv-ask-1">How did you fix it\?<\/label>.*>Mark fixed</s);
write(fixing, 'fixed', 'Downloaded week 17 again and reran');
submit(fixing, 'fixed');
const fix = take('POST', '/api/validation/issues/1/decision');
assert.deepEqual(JSON.parse(JSON.stringify(fix.body)), {decision: 'fixed', comment: 'Downloaded week 17 again and reran'});
fix.reject(new Error('No run of this Flow has been checked since run 41, which shows this. Run the Flow again, then mark it fixed.'));
await settle();
assert.equal(fixing.error.textContent, 'Not saved. No run of this Flow has been checked since run 41, which shows this. Run the Flow again, then mark it fixed.',
    'Fixed is not a way to empty the list: the card says what has to happen first');
assert.equal(state.asking.text, 'Downloaded week 17 again and reran', 'and keeps what was written for after the rerun');
submit(fixing, 'fixed');
take('POST', '/api/validation/issues/1/decision').resolve({});
await settle();
take('GET', '/api/validation/issues?view=wrong&owner=1').resolve(listing([], {open: 2, wrong: 0, fixed: 1, fixed_recently: 1}));
await settle();
assert.match(elements['dv-notice'].innerHTML, /^Marked fixed: Suspiciously small download · Flow 1 <button/);
assert.match(elements['dv-list'].innerHTML, /Nothing to fix\./);
assert.equal(page.counts().fixed_recently, 1, 'the dashboard\'s "fixed in the last 24 hours" has it');

// --- Invalid: every bad detection with its reason, to copy in one go -----------------------

click(null, {view: 'invalid'});
take('GET', '/api/validation/issues?view=invalid&owner=1').resolve(listing(
    [issue(2, {status: 'accepted', check: 'small_file', comment: 'Week 17 is a short week', decided_by: 'Ana Costa', decided_at: '2026-12-14T06:00:00'})], {open: 2, invalid: 1}));
await settle();
assert.match(elements['dv-list'].innerHTML, /^<div class="dv-tools"><button[^>]*id="dv-copy-invalid">Copy all with comments<\/button><\/div><div class="dv-grid">/);
click(null, {id: 'dv-copy-invalid'});
await settle();
assert.match(stored.clipboard, /^Suspiciously small download \| Flow 2 \| check: small_file \| run 42.*\nDetected: .*\nWhy invalid: Week 17 is a short week \(Ana Costa, 14 Dec, 10:00\)$/);
assert.equal(toasts.at(-1), '1 invalid detection copied.');
click(null, {view: 'fixed'});
take('GET', '/api/validation/issues?view=fixed&owner=1').resolve(listing([], {open: 2}));
await settle();
assert.match(elements['dv-list'].innerHTML, /Nothing has been marked fixed yet\./);
assert.doesNotMatch(elements['dv-list'].innerHTML, /dv-copy-invalid/, 'the copy button belongs to the Invalid tab');
click(null, {view: 'wrong'});
take('GET', '/api/validation/issues?view=wrong&owner=1').resolve(listing([], {open: 2}));
await settle();

page.setOwner('all');
assert.equal(stored['dashboard-owner'], 'all', 'the owner choice holds while the tab stays open');
assert.equal(page.owner(), 'all');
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

// The dashboard's numbers can open a tab of the cards.
page.show('wrong');
take('GET', '/api/validation/issues?view=wrong').resolve(listing([], {open: 0, wrong: 0}));
await settle();
assert.match(elements['dv-tabs'].innerHTML, /aria-selected="true" data-view="wrong"/);
page.show('wrong');
assert.equal(requests.length, 0, 'the tab already shown is not loaded again');

// --- Leaving the page stops the reload -----------------------------------------------------

page.dispose();
assert.equal(timers.filter(Boolean).length, 0, 'no timer is left after leaving the page');

// --- The page is wired into the app ---------------------------------------------------------

const app = read('app.js'), index = read('index.html');
assert.match(app, /validation: "dashboard"/, 'the old address of the separate page leads to the dashboard');
assert.doesNotMatch(index, /data-page="validation"/, 'no separate menu entry');
assert.match(index, /<a href="#dashboard" data-page="dashboard"[^>]*>.*Dashboard<\/span><span class="nav-count" id="nav-validation-count" hidden><\/span><\/a>/,
    'the number waiting for review sits on the Dashboard entry');
assert.ok(index.indexOf('data_validation.js') < index.indexOf('data_overview.js') && index.indexOf('data_overview.js') < index.indexOf('/static/app.js'),
    'the cards load before the dashboard that holds them, and both before app.js');

console.log('data issue cards: ok');
