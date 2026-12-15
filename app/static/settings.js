// System > Settings. One page for every app-wide setting, drawn from the
// server's registry (GET /api/system/settings). Everyone can read it; only the
// host PC can save. Unsaved edits live in settingsState, so a failed save or a
// visit to another page loses nothing.
//
// The left rail also holds the configuration pages that used to be System menu
// entries (AI, Paths, Flow workers). Those keep their own
// forms, Save buttons and access rules; this file only shows them in its panel
// area. settingsState.section is a registry section id or one of their ids.
let settingsState = {
    sections: [], canEdit: false, section: null, query: '', onlyChanged: false,
    edits: {}, errors: {}, saving: false, saveError: '', loadError: null, logs: null, logsMessage: '',
    secretEditing: null, secretConfirming: null, secretError: '', tests: {},
    portal: null, portalMode: '', portalError: '',
    pageView: null, pageLoad: 0,
    // Settings > Dashboard: the tables and views with their "data up to" queries.
    upTo: null, upToError: '', upToLoading: false, upToFind: '', upToOpen: null, upToEdits: {}, upToBusy: {}, upToMessages: {},
};

// app.js lists the moved pages in settingsSubpages. It loads after this file,
// so the list is read when it is needed, never while this file loads.
function settingsPages() {
    return typeof settingsSubpages === 'undefined' ? [] : settingsSubpages;
}

function settingsPage(id) {
    return settingsPages().find(page => page.id === id) || null;
}

function settingsFiltering() {
    return Boolean(settingsState.query || settingsState.onlyChanged);
}

// The moved page on screen, or null while a registry section or a search
// result is shown instead.
function settingsShownPage() {
    return settingsFiltering() ? null : settingsPage(settingsState.section);
}

function settingsVisibleSections() {
    return settingsState.sections.filter(section => section.groups.length || (section.links || []).length);
}

function settingsRows() {
    const rows = [];
    for (const section of settingsState.sections) {
        for (const group of section.groups) {
            for (const row of group.settings) rows.push({ ...row, section, group });
        }
    }
    return rows;
}

function settingsRow(key) {
    return settingsRows().find(row => row.key === key);
}

function settingsSame(a, b) {
    return Array.isArray(a) || Array.isArray(b) ? settingsListText(a) === settingsListText(b) : String(a) === String(b);
}

function settingsListText(value) {
    if (Array.isArray(value)) return value.join(', ');
    return String(value ?? '').split(/[,;\n]/).map(item => item.trim()).filter(Boolean).join(', ');
}

function settingsCurrent(row) {
    return Object.prototype.hasOwnProperty.call(settingsState.edits, row.key) ? settingsState.edits[row.key] : row.value;
}

function settingsIsDirty(row) {
    if (row.kind === 'secret') return false;
    if (!Object.prototype.hasOwnProperty.call(settingsState.edits, row.key)) return false;
    const edit = settingsState.edits[row.key];
    // A pending reset (null) is a change whenever something is saved here.
    if (edit === null) return row.source === 'app';
    return !settingsSame(edit, row.value);
}

function settingsDirtyKeys() {
    return settingsRows().filter(settingsIsDirty).map(row => row.key);
}

function settingsShow(row, value) {
    if (row.kind === 'bool') return value ? 'On' : 'Off';
    if (row.kind === 'choice') return row.choice_labels[row.choices.indexOf(value)] || String(value);
    if (row.kind === 'list') return settingsListText(value) || 'none';
    if (value === '' || value === null || value === undefined) return 'empty';
    // A quantity reads better grouped (10,485 MB); a port number does not.
    return typeof value === 'number' && row.unit ? value.toLocaleString('en') : String(value);
}

function settingsFieldId(key) {
    return 'st-' + key.replace(/[^A-Za-z0-9]/g, '-');
}

function settingsMetaHtml(row) {
    const dirty = settingsIsDirty(row);
    const pendingReset = settingsState.edits[row.key] === null;
    const chips = [];
    if (dirty) chips.push(`<span class="st-chip st-chip-unsaved">${pendingReset ? 'Will reset' : 'Unsaved'}</span>`);
    else chips.push(`<span class="st-chip ${row.source === 'app' ? 'st-chip-set' : ''}">${esc(row.source_text || 'Default')}</span>`);
    chips.push(`<span class="st-chip">${esc(row.applies_text)}</span>`);
    if (row.kind === 'secret') return chips.join('');
    const canReset = settingsState.canEdit && !pendingReset && (row.source === 'app' || dirty);
    const reset = canReset
        ? `<button type="button" class="st-link" data-st-reset="${esc(row.key)}">Reset to default (${esc(settingsShow(row, row.default))})</button>` : '';
    return chips.join('') + reset;
}

// A password is never sent to the browser: the row says whether one is saved,
// and offers to replace or clear it.
function settingsSecretHtml(row) {
    const id = settingsFieldId(row.key);
    const off = !settingsState.canEdit ? ' disabled' : '';
    if (settingsState.secretEditing === row.key) {
        return `<div class="st-field"><input type="password" id="${id}" autocomplete="new-password" placeholder="New value" aria-label="New ${esc(row.label.toLowerCase())}"></div>
            <div class="st-field"><button type="button" class="btn-sm" data-st-secret-save="${esc(row.key)}">Save</button>
            <button type="button" class="btn-sm btn-outline" data-st-secret-cancel>Cancel</button></div>
            ${settingsState.secretError ? `<p class="st-error" role="alert">${esc(settingsState.secretError)}</p>` : ''}`;
    }
    if (settingsState.secretConfirming === row.key) {
        return `<p class="st-confirm">Clear the saved ${esc(row.label.toLowerCase())}? Whatever signs in with it stops working until a new one is saved.</p>
            <div class="st-field"><button type="button" class="btn-sm btn-red" data-st-secret-clear="${esc(row.key)}">Clear it</button>
            <button type="button" class="btn-sm btn-outline" data-st-secret-cancel>Keep it</button></div>
            ${settingsState.secretError ? `<p class="st-error" role="alert">${esc(settingsState.secretError)}</p>` : ''}`;
    }
    return `<div class="st-secret">${row.saved ? '<strong>Saved</strong> <span aria-hidden="true">••••••••</span>' : 'Not set'}</div>
        <div class="st-field"><button type="button" class="btn-sm btn-outline" id="${id}" data-st-secret-edit="${esc(row.key)}"${off}>${row.saved ? 'Replace' : 'Add'}</button>
        ${row.saved && row.source === 'app' ? `<button type="button" class="btn-sm btn-outline" data-st-secret-ask="${esc(row.key)}"${off}>Clear</button>` : ''}</div>`;
}

function settingsControlHtml(row) {
    if (row.kind === 'secret') return settingsSecretHtml(row);
    const id = settingsFieldId(row.key);
    const value = settingsState.edits[row.key] === null ? row.default : settingsCurrent(row);
    const off = !settingsState.canEdit || settingsState.saving ? ' disabled' : '';
    const error = settingsState.errors[row.key];
    const invalid = error ? ` aria-invalid="true" aria-describedby="${id}-error"` : '';
    const range = row.minimum !== null && row.maximum !== null
        ? `${settingsShow(row, Number(row.minimum))} to ${settingsShow(row, Number(row.maximum))}` : '';
    let html;
    if (row.kind === 'int' || row.kind === 'float') {
        html = `<div class="st-field"><input type="number" id="${id}" data-st-key="${esc(row.key)}" value="${esc(value)}" min="${row.minimum ?? ''}" max="${row.maximum ?? ''}" step="${row.kind === 'int' ? 1 : 'any'}" placeholder="${esc(row.placeholder || '')}"${off}${invalid}>
            <span class="st-unit">${esc([row.unit, range].filter(Boolean).join(' · '))}</span></div>`;
    } else if (row.kind === 'time') {
        html = `<div class="st-field"><input type="time" id="${id}" data-st-key="${esc(row.key)}" value="${esc(value)}"${off}${invalid}><span class="st-unit">Dubai time</span></div>`;
    } else if (row.kind === 'bool') {
        html = `<label class="st-toggle"><input type="checkbox" id="${id}" data-st-key="${esc(row.key)}"${value ? ' checked' : ''}${off}> <span>${value ? 'On' : 'Off'}</span></label>`;
    } else if (row.kind === 'choice') {
        html = `<div class="st-field"><select id="${id}" data-st-key="${esc(row.key)}"${off}>${row.choices.map((choice, index) =>
            `<option value="${esc(choice)}"${choice === value ? ' selected' : ''}>${esc(row.choice_labels[index] || choice)}</option>`).join('')}</select></div>`;
    } else if (row.kind === 'list') {
        html = `<div class="st-field"><textarea id="${id}" data-st-key="${esc(row.key)}" rows="2" placeholder="${esc(row.placeholder || '')}"${off}${invalid}>${esc(settingsListText(value))}</textarea></div>`;
    } else {
        html = `<div class="st-field"><input type="text" id="${id}" data-st-key="${esc(row.key)}" class="${row.kind === 'path' ? 'st-mono' : ''}" value="${esc(value)}" placeholder="${esc(row.placeholder || '')}"${off}${invalid}></div>`;
    }
    return html + (error ? `<p class="st-error" id="${id}-error" role="alert">${esc(error)}</p>` : '');
}

function settingsRowHtml(row) {
    return `<div class="st-row" data-st-row="${esc(row.key)}">
        <div class="st-row-text"><label for="${settingsFieldId(row.key)}">${esc(row.label)}</label>
            ${row.help ? `<p class="st-help">${esc(row.help)}</p>` : ''}
            <div class="st-meta">${settingsMetaHtml(row)}</div></div>
        <div class="st-row-control">${settingsControlHtml(row)}</div></div>`;
}

function settingsMatches(row) {
    if (settingsState.onlyChanged && row.source !== 'app' && !settingsIsDirty(row)) return false;
    const words = settingsState.query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    const haystack = `${row.label} ${row.help} ${row.section.name} ${row.group.title}`.toLowerCase();
    return words.every(word => haystack.includes(word));
}

function settingsLogsHtml() {
    const logs = settingsState.logs;
    if (!logs) return '';
    const mb = bytes => (bytes / 1048576).toLocaleString('en', { maximumFractionDigits: bytes < 10485760 ? 1 : 0 }) + ' MB';
    const largest = (logs.largest || []).slice(0, 5).map(file =>
        `<tr><td class="st-mono">${esc(file.name)}</td><td>${mb(file.bytes)}</td><td>${file.rotated ? 'Rotated' : 'In use'}</td></tr>`).join('');
    return `<div class="st-logs" id="st-logs">
        <p><strong>${logs.exists ? `The logs folder holds ${mb(logs.total_bytes)} in ${logs.file_count} ${logs.file_count === 1 ? 'file' : 'files'}.` : 'No logs folder exists on this computer yet.'}</strong>
            ${logs.exists ? `<span class="st-help">${esc(logs.directory)}</span>` : ''}</p>
        ${largest ? `<table><thead><tr><th scope="col">Largest files</th><th scope="col">Size</th><th scope="col">State</th></tr></thead><tbody>${largest}</tbody></table>` : ''}
        <p>${settingsState.canEdit ? '<button type="button" class="btn-sm btn-outline" id="st-logs-prune">Clean up now</button>' : ''}
            <span class="st-help" id="st-logs-message" role="status">${esc(settingsState.logsMessage)}</span></p></div>`;
}

// Settings > Dashboard: one query per table or materialized view that returns how
// far its data goes. Anyone can write one; it is checked and run read-only by
// the server. A relation that needs no such value is switched to not monitored.
function settingsUpToValue(value) {
    const format = window.DataOverview && window.DataOverview.upTo;
    return format ? format(value) : String(value);
}

function settingsUpToState(item) {
    if (!item.monitored) return '<span class="st-help">Not monitored</span>';
    if (item.state === 'none') return '<span class="st-help">No query</span>';
    if (item.state === 'pending') return '<span class="st-help">Not read yet</span>';
    const value = item.data_up_to ? `Up to ${esc(settingsUpToValue(item.data_up_to))}` : '';
    const failed = item.state === 'error' ? `<span class="st-bad">Query failed: ${esc(item.error || '')}</span>` : '';
    return [value, failed].filter(Boolean).join(' · ');
}

function settingsUpToRowHtml(item, several) {
    const id = item.source_id;
    const open = settingsState.upToOpen === id;
    const busy = settingsState.upToBusy[id];
    const message = settingsState.upToMessages[id];
    const text = id in settingsState.upToEdits ? settingsState.upToEdits[id] : (item.query || '');
    const editor = open ? `<div class="st-upto-editor">
            <label class="sr-only" for="st-upto-query-${id}">Query for ${esc(item.name)}</label>
            <textarea id="st-upto-query-${id}" class="st-mono" data-st-upto-query="${id}" rows="4" spellcheck="false" placeholder="SELECT max(order_date) FROM ${esc(item.name)}">${esc(text)}</textarea>
            <p class="st-help">One SELECT that returns one value: the date, or week, this ${item.kind === 'view' ? 'view' : 'table'}'s data goes up to. It runs read-only.</p>
            <p class="st-upto-actions"><button type="button" class="btn-sm" data-st-upto="save" data-id="${id}"${busy ? ' disabled' : ''}>${busy === 'save' ? 'Saving…' : 'Save and read'}</button>
                <button type="button" class="btn-sm btn-outline" data-st-upto="try" data-id="${id}"${busy ? ' disabled' : ''}>${busy === 'try' ? 'Testing…' : 'Test'}</button>
                <button type="button" class="btn-sm btn-outline" data-st-upto="close" data-id="${id}"${busy ? ' disabled' : ''}>Cancel</button></p>
        </div>` : '';
    return `<li class="st-upto-row" data-upto-row="${id}">
        <div class="st-upto-line">
            <span class="st-mono st-upto-name">${several ? esc(item.database) + '.' : ''}${esc(item.name)}</span>
            <span class="st-upto-kind">${item.kind === 'view' ? 'Materialized view' : 'Table'}</span>
            <span class="st-upto-state">${settingsUpToState(item)}</span>
            <label class="st-upto-monitored"><input type="checkbox" data-st-upto-monitored="${id}"${(busy === 'monitor' ? !item.monitored : item.monitored) ? ' checked' : ''}${busy ? ' disabled' : ''}> Monitored</label>
            <button type="button" class="btn-sm btn-outline" data-st-upto="open" data-id="${id}" aria-expanded="${open}"${item.monitored ? '' : ' disabled'}>${item.query ? 'Edit query' : 'Add query'}</button>
        </div>
        ${message ? `<p class="st-test ${message.ok ? 'st-ok' : 'st-bad'}" role="status">${esc(message.text)}</p>` : ''}
        ${editor}</li>`;
}

function settingsUpToListHtml() {
    const data = settingsState.upTo;
    const find = settingsState.upToFind.trim().toLowerCase();
    const several = data.databases.length > 1;
    const rows = data.items.filter(item => !find || `${item.database}.${item.name}`.toLowerCase().includes(find));
    if (!data.items.length) return '<p class="st-empty">No table or materialized view is listed yet. They appear after a full scan: <a href="#scanner" data-st-page="scanner">Scanner</a>.</p>';
    if (!rows.length) return '<p class="st-empty">Nothing matches.</p>';
    return `<ul class="st-upto-list">${rows.map(item => settingsUpToRowHtml(item, several)).join('')}</ul>`;
}

// Under "Databases on the dashboard": the names the scans know, and any typed name that is none of them.
function settingsUpToDatabasesHtml() {
    const data = settingsState.upTo;
    if (!data || !data.databases.length) return '';
    const known = data.databases.map(item => `${esc(item.name)} (${item.relations})`).join(', ');
    const names = new Set(data.databases.map(item => item.name.toLowerCase()));
    const row = settingsRow('dashboard.databases');
    const typed = row ? settingsListItems(row) : [];
    const unknown = typed.filter(name => !names.has(name.toLowerCase()));
    return `<p class="st-help st-upto-known">Scanned databases, with their tables and views: ${known}</p>
        ${unknown.length ? `<p class="st-test st-bad" role="status">No scanned database is named ${esc(unknown.join(', '))}.</p>` : ''}`;
}

function settingsListItems(row) {
    const value = settingsState.edits[row.key] === null ? row.default : settingsCurrent(row);
    return (Array.isArray(value) ? value : String(value || '').split(/[,\n]/)).map(item => String(item).trim()).filter(Boolean);
}

// The Dashboard section in reading order: what is listed, data up to with its queries, then the data issue checks.
function settingsDashboardHtml(section) {
    const first = ['What is listed', 'Data up to'];
    const rank = group => (first.includes(group.title) ? first.indexOf(group.title) : first.length);
    return [...section.groups].sort((a, b) => rank(a) - rank(b)).map(group => settingsGroupHtml(section, group, '')
        + (group.title === 'What is listed' ? settingsUpToDatabasesHtml() : '')
        + (group.title === 'Data up to' ? settingsUpToHtml() : '')).join('');
}

function settingsUpToCounts() {
    const items = settingsState.upTo.items;
    return `${items.length} tables and views · ${items.filter(item => item.monitored && item.query).length} with a query · `
        + `${items.filter(item => !item.monitored).length} not monitored`;
}

function settingsUpToHtml() {
    const head = '<div class="st-group-head"><h3>Data up to queries</h3></div>';
    if (settingsState.upToError) {
        return `<div class="st-group">${head}<p class="st-test st-bad" role="alert">The tables and views could not be loaded: ${esc(settingsState.upToError)}</p>
            <p><button type="button" class="btn-sm btn-outline" data-st-upto="reload">Try again</button></p></div>`;
    }
    const data = settingsState.upTo;
    if (!data) {
        settingsUpToLoad();
        return `<div class="st-group">${head}<p class="st-empty" role="status">Loading the tables and views…</p></div>`;
    }
    return `<div class="st-group" id="st-upto">${head}
        <p class="st-help" id="st-upto-counts">${settingsUpToCounts()}</p>
        <p><label class="sr-only" for="st-upto-find">Find a table or view</label><input type="search" id="st-upto-find" placeholder="Find a table or view" value="${esc(settingsState.upToFind)}"></p>
        <div id="st-upto-list">${settingsUpToListHtml()}</div></div>`;
}

// The list is read again each time the section opens: a query may have run since.
function settingsUpToForget() {
    Object.assign(settingsState, { upTo: null, upToError: '', upToFind: '', upToOpen: null, upToEdits: {}, upToBusy: {}, upToMessages: {} });
}

async function settingsUpToLoad() {
    if (settingsState.upToLoading) return;
    settingsState.upToLoading = true;
    try {
        settingsState.upTo = await api('/api/overview/up-to');
        settingsState.upToError = '';
    } catch (error) {
        settingsState.upToError = error.message;
    }
    settingsState.upToLoading = false;
    if (settingsState.section !== 'dashboard') return;
    // "Set a query" on the dashboard names the table it was clicked on.
    const asked = Number(window.settingsUpToAsked);
    window.settingsUpToAsked = null;
    const wanted = asked && settingsState.upTo && settingsState.upTo.items.find(item => item.source_id === asked && item.monitored);
    if (wanted) settingsState.upToOpen = asked;
    settingsRefresh(wanted ? `st-upto-query-${asked}` : undefined);
    if (wanted) document.querySelector(`[data-upto-row="${asked}"]`)?.scrollIntoView({ block: 'center' });
}

// Only the list is redrawn, so the search box keeps its caret.
function settingsUpToRedraw(focusId) {
    const list = $('#st-upto-list');
    if (!list) { settingsRefresh(focusId); return; }
    list.innerHTML = settingsUpToListHtml();
    $('#st-upto-counts').textContent = settingsUpToCounts();
    if (focusId) document.getElementById(focusId)?.focus();
}

async function settingsUpToAction(action, id) {
    const state = settingsState;
    if (action === 'reload') { state.upToError = ''; state.upTo = null; settingsRefresh(); return; }
    const item = state.upTo.items.find(row => row.source_id === id);
    if (!item) return;
    const text = () => (id in state.upToEdits ? state.upToEdits[id] : (item.query || ''));
    if (action === 'open') {
        state.upToOpen = state.upToOpen === id ? null : id;
        settingsUpToRedraw(state.upToOpen === id ? `st-upto-query-${id}` : null);
        return;
    }
    if (action === 'close') {
        delete state.upToEdits[id]; delete state.upToMessages[id]; state.upToOpen = null;
        settingsUpToRedraw(); return;
    }
    state.upToBusy[id] = action;
    delete state.upToMessages[id];
    settingsUpToRedraw();
    try {
        if (action === 'try') {
            const answer = await apiPostJson(`/api/overview/up-to/${id}/try`, { query: text() });
            state.upToMessages[id] = answer.error ? { ok: false, text: `The query failed: ${answer.error}` }
                : { ok: true, text: `Returns ${settingsUpToValue(answer.data_up_to)}. Not saved yet.` };
        } else {
            const monitored = action === 'monitor' ? !item.monitored : item.monitored;
            const query = action === 'monitor' ? item.query : text();
            Object.assign(item, await apiPut(`/api/overview/up-to/${id}`, { query: query || null, monitored }));
            if (action === 'save') {
                delete state.upToEdits[id];
                if (item.query) Object.assign(item, await apiPost(`/api/overview/up-to/${id}/read`));
                state.upToMessages[id] = !item.query ? { ok: true, text: 'Saved without a query.' }
                    : item.state === 'error' ? { ok: false, text: `Saved. The query failed: ${item.error}` }
                    : { ok: true, text: `Saved. Up to ${settingsUpToValue(item.data_up_to)}.` };
                if (item.state !== 'error') state.upToOpen = null;
            } else if (!item.monitored && state.upToOpen === id) {
                state.upToOpen = null;
            }
        }
    } catch (error) {
        state.upToMessages[id] = { ok: false, text: `Not saved. ${error.message}` };
        if (action === 'try') state.upToMessages[id].text = `Not tested. ${error.message}`;
    }
    delete state.upToBusy[id];
    settingsUpToRedraw();
}

// A sign-in the portal refused, or that failed twice, is not submitted again
// by any worker. Said at the top of Connections, where it is corrected.
function settingsPortalPausedHtml() {
    const portal = settingsState.portal;
    if (!portal || !portal.paused) return '';
    const what = portal.paused_refused
        ? `${esc(portal.paused_portal || 'The portal')} refused the user ID or password${portal.paused_at ? ' on ' + esc(formatDate(portal.paused_at)) : ''}.`
        : `It was submitted ${esc(String(portal.failed_attempts))} times without ${esc(portal.paused_portal || 'the portal')} opening${portal.paused_at ? ', last on ' + esc(formatDate(portal.paused_at)) : ''}.`;
    return `<div class="st-notice" role="alert"><strong>The portal sign-in is paused.</strong> ${what}
        Metronome will not submit it again, so the account cannot be locked by repeated attempts. Correct the User ID or Password under Portal sign-in. If they are right, choose Try again.
        <span class="st-field"><button type="button" class="btn-sm btn-outline" data-st-portal="resume"${settingsState.canEdit ? '' : ' disabled'}>Try again</button></span></div>`;
}

// Flow scripts read the portal sign-in from the Windows-protected file. While
// the User ID and Password above are set, Metronome keeps that file as a copy
// of them, so there is nothing to replace or clear here: only whether the
// copy is in step.
function settingsPortalCopyHtml(portal) {
    const state = portal.copy_current ? 'Matches the fields above'
        : portal.available ? 'Not written yet' : 'Written on the Windows host PC only';
    return `<div class="st-group"><div class="st-group-head"><h3>Encrypted copy of the portal sign-in</h3></div>
        <div class="st-row"><div class="st-row-text"><label for="st-portal-copy">ASAP and GSCM login, encrypted, for Flow scripts</label>
            <p class="st-help">Flow scripts read the portal sign-in from an encrypted file kept for the Windows account the Metronome services run as. Metronome writes that file from the User ID and Password above each time it starts, each time a worker starts, and whenever either one changes. To change the sign-in, change it above; this copy follows. It is never shown here.</p>
            <div class="st-meta"><span class="st-chip ${portal.copy_current ? 'st-chip-set' : ''}">${state}</span></div></div>
            <div class="st-row-control"><output id="st-portal-copy" class="st-secret">${portal.copy_current ? '<strong>Saved</strong> <span aria-hidden="true">••••••••</span>' : 'Not written'}</output></div></div></div>`;
}

// Without a sign-in in the fields above, the Windows-protected file is the
// older stand-alone ASAP and GSCM login, with its own block: saved or not,
// replace, clear.
function settingsPortalHtml() {
    const portal = settingsState.portal;
    if (!portal) return '';
    if (portal.source === 'settings_file') return settingsPortalCopyHtml(portal);
    const off = !settingsState.canEdit || !portal.available ? ' disabled' : '';
    const error = settingsState.portalError ? `<p class="st-error" role="alert">${esc(settingsState.portalError)}</p>` : '';
    let control;
    if (settingsState.portalMode === 'edit') {
        control = `<div class="st-field"><input type="text" id="st-portal-user" autocomplete="off" spellcheck="false" placeholder="User ID" aria-label="Portal user ID"></div>
            <div class="st-field"><input type="password" id="st-portal-password" autocomplete="new-password" placeholder="Password" aria-label="Portal password"></div>
            <div class="st-field"><button type="button" class="btn-sm" data-st-portal="save">Save</button>
            <button type="button" class="btn-sm btn-outline" data-st-portal="cancel">Cancel</button></div>${error}`;
    } else if (settingsState.portalMode === 'confirm') {
        control = `<p class="st-confirm">Clear the saved portal sign-in? When a portal session expires, Flows that need it wait for someone to sign in by hand on the host PC.</p>
            <div class="st-field"><button type="button" class="btn-sm btn-red" data-st-portal="clear">Clear it</button>
            <button type="button" class="btn-sm btn-outline" data-st-portal="cancel">Keep it</button></div>${error}`;
    } else {
        control = `<div class="st-secret">${portal.configured ? '<strong>Saved</strong> <span aria-hidden="true">••••••••</span>' : 'Not set'}</div>
            <div class="st-field"><button type="button" class="btn-sm btn-outline" id="st-portal-edit" data-st-portal="edit"${off}>${portal.configured ? 'Replace' : 'Add'}</button>
            ${portal.configured ? `<button type="button" class="btn-sm btn-outline" data-st-portal="ask"${off}>Clear</button>` : ''}</div>`;
    }
    const chips = [`<span class="st-chip ${portal.configured ? 'st-chip-set' : ''}">${portal.configured && portal.updated_at ? 'Saved ' + esc(formatDate(portal.updated_at)) : portal.configured ? 'Saved' : 'Not set'}</span>`,
        `<span class="st-chip">${portal.configured ? 'In use' : 'Used when the fields above are empty'}</span>`];
    return `<div class="st-group"><div class="st-group-head"><h3>Encrypted portal sign-in from an earlier version</h3></div>
        <div class="st-row"><div class="st-row-text"><label for="st-portal-edit">ASAP and GSCM login, encrypted</label>
            <p class="st-help">Workers use the User ID and Password under Portal sign-in above when both are set, and this file then becomes a copy of them. This older sign-in, kept encrypted for the Windows account the Metronome services run as, is used only while those are empty. It is never shown here.</p>
            <div class="st-meta">${chips.join('')}</div></div>
            <div class="st-row-control">${control}</div></div></div>`;
}

function settingsPortalMatches() {
    if (settingsState.onlyChanged) return false;
    const words = settingsState.query.toLowerCase().split(/\s+/).filter(Boolean);
    const haystack = 'portal sign-in asap gscm login password user connections';
    return words.every(word => haystack.includes(word));
}

function settingsGroupHtml(section, group, prefix) {
    const rows = group.settings.map(row => ({ ...row, section, group })).filter(settingsMatches);
    if (!rows.length) return '';
    const extra = section.id === 'updates' && group.title === 'Logs' && !settingsState.query && !settingsState.onlyChanged ? settingsLogsHtml() : '';
    const test = group.test ? settingsState.tests[group.test] : null;
    const testButton = group.test && settingsState.canEdit
        ? `<button type="button" class="btn-sm btn-outline" data-st-test="${esc(group.test)}"${test === 'busy' ? ' disabled' : ''}>${test === 'busy' ? 'Testing…' : 'Test connection'}</button>` : '';
    const testLine = test && test !== 'busy'
        ? `<p class="st-test ${test.ok ? 'st-ok' : 'st-bad'}" role="status">${esc(test.message)}</p>` : '';
    return `<div class="st-group"><div class="st-group-head"><h3>${prefix ? esc(prefix) + ' · ' : ''}${esc(group.title)}</h3>${testButton}</div>${testLine}${rows.map(settingsRowHtml).join('')}${extra}</div>`;
}

// The search box reads the registry. A moved page that matches by name or by
// what it holds is offered as a link, so it can be found from the same box.
function settingsPageMatchesHtml() {
    const words = settingsState.query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return '';
    const hits = settingsPages().filter(page => words.every(word => `${page.name} ${page.about}`.toLowerCase().includes(word)));
    if (!hits.length) return '';
    return `<div class="st-group"><h3>More settings</h3><ul class="st-links">${hits.map(page =>
        `<li><a href="#settings/${esc(page.id)}" data-st-section="${esc(page.id)}">${esc(page.name)}</a> <span class="st-help">${esc(page.about)}</span></li>`).join('')}</ul></div>`;
}

function settingsPanelHtml() {
    const filtering = settingsFiltering();
    if (filtering) {
        const body = settingsState.sections.map(section =>
            section.groups.map(group => settingsGroupHtml(section, group, section.name)).join('')).join('')
            + (settingsPortalMatches() ? settingsPortalPausedHtml() + settingsPortalHtml() : '') + settingsPageMatchesHtml();
        const title = settingsState.query ? `Settings matching "${esc(settingsState.query)}"` : 'Settings changed from their defaults';
        return `<header><h2>${title}</h2></header>${body || '<p class="st-empty">Nothing matches. Clear the search box or untick "Only changed from default" to see every setting.</p>'}`;
    }
    const section = settingsState.sections.find(item => item.id === settingsState.section) || settingsState.sections[0];
    if (!section) return '<p class="st-empty">No settings are available.</p>';
    const links = (section.links || []).map(link => {
        const moved = settingsPage(link.page);
        const anchor = moved
            ? `<a href="#settings/${esc(moved.id)}" data-st-section="${esc(moved.id)}">${esc(link.label)}</a>`
            : `<a href="#${esc(link.page)}" data-st-page="${esc(link.page)}">${esc(link.label)}</a>`;
        const note = [moved ? `Under ${moved.name} in More settings.` : '', link.note].filter(Boolean).join(' ');
        return `<li>${anchor}${note ? ` <span class="st-help">${esc(note)}</span>` : ''}</li>`;
    }).join('');
    return `<header><h2>${esc(section.name)}</h2><p>${esc(section.blurb)}</p></header>
        ${section.id === 'connections' ? settingsPortalPausedHtml() : ''}
        ${section.id === 'dashboard' ? settingsDashboardHtml(section) : section.groups.map(group => settingsGroupHtml(section, group, '')).join('')}
        ${section.id === 'connections' ? settingsPortalHtml() : ''}
        ${links ? `<div class="st-group"><h3>Set somewhere else</h3><ul class="st-links">${links}</ul></div>` : ''}`;
}

function settingsRailHtml() {
    const filtering = settingsFiltering();
    const registry = settingsVisibleSections().map(section => {
        const unsaved = section.groups.reduce((count, group) =>
            count + group.settings.filter(row => settingsIsDirty({ ...row, section, group })).length, 0);
        const current = !filtering && section.id === settingsState.section;
        return `<button type="button" data-st-section="${esc(section.id)}" aria-current="${current}"><span>${esc(section.name)}</span>${unsaved ? `<span class="st-count">${unsaved} unsaved</span>` : ''}</button>`;
    }).join('');
    const moved = settingsPages().map(page =>
        `<button type="button" data-st-section="${esc(page.id)}" aria-current="${!filtering && page.id === settingsState.section}"><span>${esc(page.name)}</span></button>`).join('');
    return registry + (moved ? `<p class="st-rail-label">More settings</p>${moved}` : '');
}

// What the moved page's place holds: its own markup, a loading line, or why it
// could not be loaded.
function settingsEmbedHtml() {
    const page = settingsPage(settingsState.section);
    if (!page) return '';
    const view = settingsState.pageView;
    if (!view || view.id !== page.id) return `<p class="st-empty" role="status">Loading ${esc(page.name)}…</p>`;
    if (view.error !== undefined) {
        return `<section class="settings-panel st-panel" role="alert"><header><h2>Could not load ${esc(page.name)}</h2><p>${esc(view.error)}</p></header>
            <p class="st-embed-retry"><button type="button" class="btn-outline" data-st-section="${esc(page.id)}">Try again</button></p></section>`;
    }
    return view.html;
}

// Who may change what is decided by the server and differs per page, so the
// notice says only what holds for the section on screen.
function settingsNoticeHtml() {
    if (settingsState.canEdit) return '';
    const page = settingsShownPage();
    if (!page) return '<p class="st-notice" role="note"><strong>Only the host PC can change settings.</strong> You are looking from another computer, so everything here is read-only. On the host PC, open Metronome as http://localhost:8000.</p>';
    if (!page.hostOnly) return '';
    return `<p class="st-notice" role="note"><strong>Only the host PC can save changes to ${esc(page.name)}.</strong> You are looking from another computer. On the host PC, open Metronome as http://localhost:8000.</p>`;
}

function settingsSaveBarHtml() {
    const count = settingsDirtyKeys().length;
    const errors = Object.keys(settingsState.errors).length;
    if (!count && !settingsState.saveError) return '';
    let message = `${count} unsaved ${count === 1 ? 'change' : 'changes'}${settingsShownPage() ? ' in other sections' : ''}`;
    let tone = '';
    if (settingsState.saving) message = 'Saving…';
    else if (settingsState.saveError) { message = settingsState.saveError; tone = ' st-bad'; }
    else if (errors) { message = `Fix the ${errors === 1 ? 'highlighted setting' : errors + ' highlighted settings'} to save. Your other changes are kept.`; tone = ' st-bad'; }
    return `<div class="st-savebar"><span class="st-savebar-message${tone}" role="status">${esc(message)}</span>
        <span class="st-savebar-actions"><button type="button" class="btn-outline" id="st-discard"${settingsState.saving || !count ? ' disabled' : ''}>Discard</button>
        <button type="button" id="st-save"${settingsState.saving || !count ? ' disabled' : ''}>${settingsState.saving ? 'Saving…' : settingsState.saveError ? 'Try again' : 'Save changes'}</button></span></div>`;
}

function settingsPageHtml() {
    if (settingsState.loadError) {
        return `<div class="page-header"><div><h1>Settings</h1></div></div>
            <section class="settings-panel st-panel" role="alert"><h2>Could not load settings</h2><p>${esc(settingsState.loadError)}</p>
            <button type="button" class="btn-outline" id="st-retry">Try again</button></section>`;
    }
    const page = settingsShownPage();
    return `<div class="st-page" id="st-page">
        <div class="page-header st-header"><div><h1>Settings</h1>
            <p class="subtitle">Connections, folders, schedules and limits for the whole app.<span id="st-logged"${page ? ' hidden' : ''}> Every change is recorded in the Event Log with who made it.</span></p></div>
            <div class="st-tools"><label class="sr-only" for="st-search">Find a setting</label>
                <input type="search" id="st-search" placeholder="Find a setting" value="${esc(settingsState.query)}">
                <label class="st-check"><input type="checkbox" id="st-only-changed"${settingsState.onlyChanged ? ' checked' : ''}> Only changed from default</label></div></div>
        <div id="st-notice-slot">${settingsNoticeHtml()}</div>
        <div class="st-layout"><div class="st-rail" id="st-rail" role="navigation" aria-label="Settings sections">${settingsRailHtml()}</div>
            <section class="settings-panel st-panel" id="st-panel"${page ? ' hidden' : ''}>${page ? '' : settingsPanelHtml()}</section>
            <div class="st-embed" id="st-embed"${page ? '' : ' hidden'}>${settingsEmbedHtml()}</div></div>
        <div id="st-savebar-slot">${settingsSaveBarHtml()}</div></div>`;
}

async function settingsLoad() {
    try {
        const data = await api('/api/system/settings');
        settingsState.sections = data.sections;
        settingsState.canEdit = Boolean(data.can_edit);
        settingsState.loadError = null;
        if (!settingsKnownSection(settingsState.section)) settingsState.section = settingsVisibleSections()[0]?.id || null;
    } catch (error) {
        settingsState.loadError = error.message;
    }
    try { settingsState.logs = await api('/api/system/logs'); } catch (_) { settingsState.logs = null; }
    try { settingsState.portal = await api('/api/system/settings/portal-login'); } catch (_) { settingsState.portal = null; }
}

function settingsKnownSection(id) {
    return Boolean(settingsPage(id)) || settingsVisibleSections().some(section => section.id === id);
}

// A moved page draws itself from its own API. Its failure is shown in its own
// place and never takes the rest of Settings down with it.
async function settingsRenderPage(page) {
    try {
        return { id: page.id, html: await page.render() };
    } catch (error) {
        return { id: page.id, error: error.message };
    }
}

// "section" is set when an address or another page asked for one section
// (#settings/flows, or the old #paths); without it Settings reopens where it
// was left.
async function renderSettings(section) {
    if (section) { settingsState.section = section; settingsState.query = ''; settingsState.onlyChanged = false; }
    settingsUpToForget();
    const load = ++settingsState.pageLoad;
    const page = settingsPage(settingsState.section);
    settingsState.pageView = null;
    const [, view] = await Promise.all([settingsLoad(), page ? settingsRenderPage(page) : null]);
    if (load === settingsState.pageLoad && settingsPage(settingsState.section) === page) settingsState.pageView = view;
    return settingsPageHtml();
}

// Inside Settings the moved page is a section: its page title becomes a
// section title that matches its name in the rail, and its own binder wires
// its controls exactly as on its former page.
function settingsMountPage() {
    const host = $('#st-embed'), page = settingsPage(settingsState.section), view = settingsState.pageView;
    if (!host || !page || !view || view.id !== page.id || view.error !== undefined) return;
    const title = host.querySelector('.page-header h1');
    if (title) {
        const heading = document.createElement('h2');
        heading.textContent = page.name;
        title.replaceWith(heading);
    }
    page.bind();
}

// The address names the open section, so a reload or a copied link returns to
// it. Neither call fires hashchange.
function settingsSyncAddress(push) {
    if (!settingsState.section || !$('#st-page')) return;
    const address = `#settings/${settingsState.section}`;
    if (location.hash === address) return;
    if (push) history.pushState(null, '', address); else history.replaceState(null, '', address);
}

// A moved page can save a value the registry shows as well: Flow workers and
// the Workers group under Flows hold the same five. After one was open the
// registry is read again, so its rows never show what was true before that
// save. Unsaved edits are kept; a failed read keeps what is on screen.
async function settingsReloadRegistry() {
    let data;
    try { data = await api('/api/system/settings'); } catch (_) { return; }
    if (!$('#st-page') || JSON.stringify(data.sections) === JSON.stringify(settingsState.sections)) return;
    settingsState.sections = data.sections;
    settingsState.canEdit = Boolean(data.can_edit);
    settingsRefresh();
}

// The other direction: the save bar stays in reach while a moved page is
// open, so the registry can save a value that page's form is also showing.
// The form's control is then set to the saved value. Left as it was, the
// form's own Save, which sends every field, would put the old value back.
// Nothing else typed into the form is touched.
function settingsReconcilePage(changedKeys) {
    const page = settingsPage(settingsState.section), host = $('#st-embed');
    if (!page || !page.shared || !host) return;
    for (const key of changedKeys) {
        const selector = page.shared[key], row = settingsRow(key);
        const control = selector ? host.querySelector(selector) : null;
        if (control && row) control.value = String(row.value);
    }
}

// A new portal user ID or password is a different sign-in: which one is in
// use, and whether it is paused, has to be read again after either is saved.
async function settingsReloadPortalState(savedKeys) {
    if (!savedKeys.some(key => String(key).startsWith('conn.portal_'))) return;
    try { settingsState.portal = await api('/api/system/settings/portal-login'); settingsRefresh(); } catch (_) { /* keeps what is shown */ }
}

// Open one section without leaving the page: a registry section at once, a
// moved page as soon as its own data has loaded.
async function settingsOpenSection(id) {
    if (!settingsKnownSection(id)) id = settingsVisibleSections()[0]?.id || null;
    const embed = $('#st-embed');
    if (!id || !embed) return;
    const reload = settingsPage(settingsState.section) ? settingsReloadRegistry() : null;
    // The clicked rail entry or link is redrawn below; keyboard focus follows
    // to the entry of the section that opened instead of being dropped.
    const refocus = $('#st-rail').contains(document.activeElement) || $('#st-panel').contains(document.activeElement);
    settingsState.section = id; settingsState.query = ''; settingsState.onlyChanged = false;
    settingsUpToForget();
    $('#st-search').value = ''; $('#st-only-changed').checked = false;
    const page = settingsPage(id);
    const load = ++settingsState.pageLoad;
    settingsState.pageView = null;
    embed.innerHTML = settingsEmbedHtml();
    settingsRefresh();
    if (refocus) $('#st-rail').querySelector(`[data-st-section="${id}"]`)?.focus({ preventScroll: true });
    settingsSyncAddress(true);
    if (page) {
        const view = await settingsRenderPage(page);
        if (load === settingsState.pageLoad && embed.isConnected) {
            settingsState.pageView = view;
            embed.innerHTML = settingsEmbedHtml();
            settingsMountPage();
        }
    }
    await reload;
}

function settingsRefresh(focusId) {
    const rail = $('#st-rail'), panel = $('#st-panel'), slot = $('#st-savebar-slot'), embed = $('#st-embed');
    if (!rail || !panel || !slot || !embed) return;
    // A moved page keeps its own DOM while a search hides it, so anything
    // typed into its form is still there when the search is cleared.
    const page = settingsShownPage();
    rail.innerHTML = settingsRailHtml();
    panel.hidden = Boolean(page);
    embed.hidden = !page;
    panel.innerHTML = page ? '' : settingsPanelHtml();
    if (!settingsPage(settingsState.section)) { embed.innerHTML = ''; settingsState.pageView = null; }
    slot.innerHTML = settingsSaveBarHtml();
    $('#st-notice-slot').innerHTML = settingsNoticeHtml();
    $('#st-logged').hidden = Boolean(page);
    if (focusId) document.getElementById(focusId)?.focus();
}

function settingsReadControl(control, row) {
    if (row.kind === 'bool') return control.checked;
    if (row.kind === 'int' || row.kind === 'float') return control.value === '' ? '' : Number(control.value);
    return control.value;
}

async function settingsSave() {
    if (settingsState.saving) return;
    const keys = settingsDirtyKeys();
    if (!keys.length) return;
    const values = {};
    for (const key of keys) {
        const row = settingsRow(key);
        const edit = settingsState.edits[key];
        values[key] = edit === null ? null : row.kind === 'list' ? settingsListText(edit) : edit;
    }
    settingsState.saving = true; settingsState.saveError = ''; settingsState.errors = {};
    settingsRefresh();
    try {
        const response = await fetch('/api/system/settings', {
            method: 'PUT', headers: apiHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ values }),
        });
        const payload = await response.json().catch(() => ({}));
        if (response.status === 422 && payload.errors) {
            settingsState.errors = payload.errors;
            const first = settingsRow(Object.keys(payload.errors)[0]);
            if (first && !settingsState.query && !settingsState.onlyChanged) settingsState.section = first.section.id;
            settingsState.saving = false;
            settingsRefresh(first ? settingsFieldId(first.key) : null);
            return;
        }
        if (!response.ok) {
            // The server's own sentence says whether anything was saved.
            const refusal = new Error(typeof payload.detail === 'string' ? payload.detail : `The server answered ${response.status}.`);
            refusal.fromServer = true;
            throw refusal;
        }
        settingsState.sections = payload.sections;
        settingsState.canEdit = Boolean(payload.can_edit);
        settingsState.edits = {};
        settingsState.saving = false;
        settingsState.tests = {};  // an earlier test result described the old values
        settingsRefresh();
        settingsReconcilePage(payload.changed || []);
        await settingsReloadPortalState(payload.changed || []);
        const saved = (payload.changed || []).length;
        const newRuns = (payload.changed || []).some(key => settingsRow(key)?.applies === 'new_runs');
        toast(`Saved ${saved} ${saved === 1 ? 'setting' : 'settings'}.${newRuns ? ' Runs already in progress keep their old values.' : ''}`);
    } catch (error) {
        settingsState.saving = false;
        settingsState.saveError = error.fromServer
            ? `${error.message} Your changes are still here.`
            : `Nothing was saved: the app could not be reached (${String(error.message).replace(/\.$/, '')}). Your changes are still here.`;
        settingsRefresh();
    }
}

async function settingsSecretAction(button) {
    const data = button.dataset;
    settingsState.secretError = '';
    if ('stSecretCancel' in data) { settingsState.secretEditing = null; settingsState.secretConfirming = null; settingsRefresh(); return; }
    if (data.stSecretEdit) { settingsState.secretEditing = data.stSecretEdit; settingsState.secretConfirming = null; settingsRefresh(settingsFieldId(data.stSecretEdit)); return; }
    if (data.stSecretAsk) { settingsState.secretConfirming = data.stSecretAsk; settingsState.secretEditing = null; settingsRefresh(); return; }
    const key = data.stSecretSave || data.stSecretClear;
    const row = settingsRow(key);
    const clearing = Boolean(data.stSecretClear);
    const input = document.getElementById(settingsFieldId(key));
    if (!clearing && !input.value) { settingsState.secretError = 'Enter the new value, or choose Cancel.'; settingsRefresh(settingsFieldId(key)); return; }
    button.disabled = true;
    try {
        const response = await fetch(`/api/system/settings/secret/${encodeURIComponent(key)}`, clearing
            ? { method: 'DELETE', headers: apiHeaders() }
            : { method: 'PUT', headers: apiHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ value: input.value }) });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(typeof payload.detail === 'string' ? payload.detail : `The server answered ${response.status}.`);
        settingsState.sections = payload.sections;
        settingsState.secretEditing = null; settingsState.secretConfirming = null;
        settingsRefresh();
        toast(clearing ? `${row.label} cleared.` : `${row.label} saved. It is used from the next sign-in; nothing needs restarting.`);
        await settingsReloadPortalState([key]);
    } catch (error) {
        // The typed value stays in the field so it can be corrected or retried.
        settingsState.secretError = error.message;
        const typed = input ? input.value : '';
        settingsRefresh(settingsFieldId(key));
        const field = document.getElementById(settingsFieldId(key));
        if (field && field.type === 'password') field.value = typed;
    }
}

async function settingsPortalAction(button) {
    const action = button.dataset.stPortal;
    settingsState.portalError = '';
    if (action === 'cancel') { settingsState.portalMode = ''; settingsRefresh('st-portal-edit'); return; }
    if (action === 'edit') { settingsState.portalMode = 'edit'; settingsRefresh('st-portal-user'); return; }
    if (action === 'ask') { settingsState.portalMode = 'confirm'; settingsRefresh(); return; }
    if (action === 'resume') {
        // The owner says the sign-in is right after all; workers may submit it again.
        button.disabled = true;
        try {
            const response = await fetch('/api/system/settings/portal-login/resume', { method: 'POST', headers: apiHeaders() });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(typeof payload.detail === 'string' ? payload.detail : `The server answered ${response.status}.`);
            settingsState.portal = payload;
            settingsRefresh();
            toast('The portal sign-in will be tried again the next time a portal asks for it.');
        } catch (error) {
            button.disabled = false;
            toast(error.message);
        }
        return;
    }
    const user = $('#st-portal-user'), password = $('#st-portal-password');
    const typed = { user: user ? user.value : '', password: password ? password.value : '' };
    if (action === 'save' && (!typed.user.trim() || !typed.password)) {
        settingsState.portalError = 'Enter both the user ID and the password, or choose Cancel.';
        settingsRefresh(typed.user.trim() ? 'st-portal-password' : 'st-portal-user');
        $('#st-portal-user').value = typed.user; $('#st-portal-password').value = typed.password;
        return;
    }
    button.disabled = true;
    try {
        const response = await fetch('/api/system/settings/portal-login', action === 'clear'
            ? { method: 'DELETE', headers: apiHeaders() }
            : { method: 'PUT', headers: apiHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ username: typed.user, password: typed.password }) });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(typeof payload.detail === 'string' ? payload.detail : `The server answered ${response.status}.`);
        settingsState.portal = payload;
        settingsState.portalMode = '';
        settingsRefresh('st-portal-edit');
        toast(action === 'clear' ? 'Portal sign-in cleared.' : 'Portal sign-in saved. Workers use it the next time a portal asks them to sign in.');
    } catch (error) {
        // What was typed stays in the fields so it can be corrected or retried.
        settingsState.portalError = error.message;
        settingsRefresh();
        if ($('#st-portal-user')) { $('#st-portal-user').value = typed.user; $('#st-portal-password').value = typed.password; }
    }
}

async function settingsTest(name) {
    const group = settingsState.sections.flatMap(section => section.groups.map(item => ({ ...item, section }))).find(item => item.test === name);
    const unsaved = group && group.settings.some(row => settingsIsDirty({ ...row, section: group.section, group }));
    if (unsaved) {
        settingsState.tests[name] = { ok: false, message: 'Save your changes first. The test signs in with the saved values.' };
        settingsRefresh(); return;
    }
    settingsState.tests[name] = 'busy';
    settingsRefresh();
    try {
        settingsState.tests[name] = await apiPost(`/api/system/settings/test/${encodeURIComponent(name)}`);
    } catch (error) {
        settingsState.tests[name] = { ok: false, message: `The test did not run: ${error.message}` };
    }
    settingsRefresh();
}

function bindSettingsPage() {
    const page = $('#st-page');
    if (!page) {
        const retry = $('#st-retry');
        if (retry) retry.onclick = () => navigate('settings');
        return;
    }
    page.addEventListener('input', event => {
        const target = event.target;
        if (target.id === 'st-search') { settingsState.query = target.value.trim(); settingsRefresh(); return; }
        if (target.id === 'st-upto-find') { settingsState.upToFind = target.value; settingsUpToRedraw(); return; }
        if (target.dataset.stUptoQuery) { settingsState.upToEdits[Number(target.dataset.stUptoQuery)] = target.value; return; }
        const key = target.dataset.stKey;
        const row = key && settingsRow(key);
        if (!row) return;
        settingsState.edits[key] = settingsReadControl(target, row);
        settingsState.saveError = '';
        if (settingsState.errors[key]) {
            delete settingsState.errors[key];
            document.getElementById(settingsFieldId(key) + '-error')?.remove();
            target.removeAttribute('aria-invalid');
        }
        if (row.kind === 'bool' || row.kind === 'choice') { settingsRefresh(settingsFieldId(key)); return; }
        // Typing must not rebuild the field, or the caret would jump.
        const meta = target.closest('.st-row')?.querySelector('.st-meta');
        if (meta) meta.innerHTML = settingsMetaHtml(row);
        $('#st-rail').innerHTML = settingsRailHtml();
        $('#st-savebar-slot').innerHTML = settingsSaveBarHtml();
    });
    page.addEventListener('change', event => {
        if (event.target.id === 'st-only-changed') { settingsState.onlyChanged = event.target.checked; settingsRefresh(); }
        if (event.target.dataset.stUptoMonitored) settingsUpToAction('monitor', Number(event.target.dataset.stUptoMonitored));
    });
    page.addEventListener('click', async event => {
        const section = event.target.closest('[data-st-section]');
        if (section) { event.preventDefault(); await settingsOpenSection(section.dataset.stSection); return; }
        const reset = event.target.closest('[data-st-reset]');
        if (reset) {
            const row = settingsRow(reset.dataset.stReset);
            // Nothing saved here: undo the edit. Something saved: plan a reset.
            if (row.source === 'app') settingsState.edits[row.key] = null; else delete settingsState.edits[row.key];
            delete settingsState.errors[row.key];
            settingsRefresh(); return;
        }
        const secretButton = event.target.closest('[data-st-secret-edit], [data-st-secret-ask], [data-st-secret-cancel], [data-st-secret-save], [data-st-secret-clear]');
        if (secretButton) { await settingsSecretAction(secretButton); return; }
        const portalButton = event.target.closest('[data-st-portal]');
        if (portalButton) { await settingsPortalAction(portalButton); return; }
        const upToButton = event.target.closest('[data-st-upto]');
        if (upToButton) { await settingsUpToAction(upToButton.dataset.stUpto, Number(upToButton.dataset.id)); return; }
        const testButton = event.target.closest('[data-st-test]');
        if (testButton) { await settingsTest(testButton.dataset.stTest); return; }
        const link = event.target.closest('[data-st-page]');
        if (link) { event.preventDefault(); navigate(link.dataset.stPage); return; }
        if (event.target.id === 'st-save') { settingsSave(); return; }
        if (event.target.id === 'st-discard') {
            settingsState.edits = {}; settingsState.errors = {}; settingsState.saveError = '';
            settingsRefresh(); toast('Changes discarded.'); return;
        }
        if (event.target.id === 'st-logs-prune') {
            const button = event.target; button.disabled = true;
            try {
                const result = await apiPost('/api/system/logs/prune');
                settingsState.logs = result;
                settingsState.logsMessage = result.deleted_files
                    ? `Deleted ${result.deleted_files} ${result.deleted_files === 1 ? 'file' : 'files'}, ${(result.deleted_bytes / 1048576).toLocaleString('en', { maximumFractionDigits: 1 })} MB.`
                    : 'Nothing to delete: every log is within the limits.';
            } catch (error) {
                settingsState.logsMessage = `Clean-up did not run: ${error.message}`;
            }
            settingsRefresh();
        }
    });
    settingsMountPage();
    settingsSyncAddress(false);
}
