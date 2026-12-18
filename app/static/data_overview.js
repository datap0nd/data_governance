// Dashboard, top part: how many production Flows failed, then the HTML reports,
// materialized views and tables, each list closed until opened and saying how
// many of its rows need someone, with when each was last refreshed and how far
// its data goes, and the data issue cards (data_validation.js). It opens on what
// belongs to the person using this browser; the Owner box shows someone else's,
// or everything.
window.DataOverview = (() => {
    const state = { data: null, sort: "flag", down: false, text: "", timer: null, busy: false, seen: "", opened: null, reading: new Set(), note: "", readsOpen: new Set() };
    const day = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dubai", day: "numeric", month: "short", year: "numeric" });
    const clock = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Dubai", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
    });
    const el = id => document.getElementById(id);

    function instant(value) {
        if (!value) return null;
        const text = String(value);
        const parsed = new Date(/^\d{4}-\d\d-\d\d$/.test(text) ? `${text}T00:00:00Z`
            : /[zZ]|[+-]\d\d:?\d\d$/.test(text) ? text : `${text}Z`);
        return Number.isNaN(parsed.getTime()) ? null : parsed;
    }

    // "3 d ago", from now; days for anything older than two days.
    function ago(value, now = Date.now()) {
        const at = instant(value);
        if (!at) return "";
        const minutes = Math.max(0, Math.round((now - at.getTime()) / 60000));
        if (minutes < 1) return "just now";
        if (minutes < 60) return `${minutes} min ago`;
        if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h ago`;
        return `${Math.round(minutes / 1440)} d ago`;
    }

    // A date stays a date; an instant is shown in Dubai time.
    function shown(value) {
        if (!value) return "";
        const text = String(value);
        if (/^\d{4}-\d\d-\d\d$/.test(text)) return day.format(instant(text));
        const at = instant(text);
        return at ? clock.format(at) : text;
    }

    // A query may return a date or something else, a week number for instance, which is shown as it came.
    const isDate = value => /^\d{4}-\d\d-\d\d/.test(String(value || ""));
    const upTo = value => (isDate(value) ? shown(value) : String(value));

    const owner = () => window.DataValidation.owner();

    // Does something with these owners belong to the owner being shown?
    function shownFor(ids) {
        const chosen = owner();
        if (chosen === "all") return true;
        return chosen === "none" ? !ids.length : ids.includes(Number(chosen));
    }

    const nameOf = id => ((state.data?.people || []).find(person => person.id === id) || {}).name || "";
    const ownerNames = item => item.owner_ids.map(nameOf).filter(Boolean).join(", ");

    // The person using this browser first, then everything, then the others.
    function ownerHtml(people) {
        const chosen = owner(), me = window._currentUser?.person_id;
        const option = (value, label) => `<option value="${esc(value)}"${String(value) === chosen ? " selected" : ""}>${esc(label)}</option>`;
        const mine = people.find(person => person.id === me);
        return `<label class="ov-owner">Owner <select id="ov-owner">${mine ? option(mine.id, `${mine.name} (you)`) : ""}${option("all", "All")}`
            + people.filter(person => person !== mine).map(person => option(person.id, person.name)).join("")
            + `${option("none", "No owner")}</select></label>`;
    }

    function tilesHtml(data, counts) {
        const flows = data.failed_flows.flows.filter(flow => shownFor(flow.owner_id ? [flow.owner_id] : []));
        const failed = { flows, count: flows.length };
        const names = failed.flows.slice(0, 3).map(flow => flow.name).join(", ") + (failed.count > 3 ? ` +${failed.count - 3}` : "");
        const tile = (target, count, label, cls, detail = "") =>
            `<button type="button" class="ov-tile${cls ? ` ${cls}` : ""}" data-tile="${target}">`
            + `<strong>${Number(count)}</strong><span>${label}</span>${detail ? `<small>${esc(detail)}</small>` : ""}</button>`;
        const fixed = Number(counts.fixed_recently || 0);
        return tile("flows", failed.count, "Failed Flows in production", failed.count > 0 ? "ov-bad" : "", names)
            + tile("open", counts.open, "Data issues to review", counts.open > 0 ? "ov-bad" : "")
            + tile("fixed", fixed, "Fixed in the last 24 hours", fixed ? "" : "ov-unknown");
    }

    // The three lists, in the order a person reads them: what people open, then what it is built from.
    const GROUPS = [
        ["report", "HTML reports", "Last published"],
        ["view", "Materialized views", "Last refreshed"],
        ["table", "Tables", "Last refreshed"],
    ];
    const OPEN_KEY = "dashboard-open-sections";

    // Which lists are open, kept for this browser; all start closed.
    function openGroups() {
        if (state.opened) return state.opened;
        let value = [];
        try { value = JSON.parse(localStorage.getItem(OPEN_KEY) || "[]"); } catch (_) { /* storage is off */ }
        return state.opened = new Set(Array.isArray(value) ? value : []);
    }

    const SORTS = {
        name: item => item.name.toLowerCase(),
        refreshed: item => instant(item.last_refreshed)?.getTime() ?? null,
        up_to: item => (isDate(item.data_up_to) ? instant(item.data_up_to)?.getTime() : null) ?? null,
        flow: item => (item.flow_name || "").toLowerCase() || null,
        owner: item => ownerNames(item).toLowerCase() || null,
    };

    function flagged(item) { return item.attention.length > 0; }

    // A name the script returned and no scan has listed counts as a table.
    const groupOf = item => item.kind;
    const everything = data => [...data.reports, ...data.objects.items];
    const needle = () => state.text.trim().toLowerCase();

    function matches(item, text) {
        return !text || [item.name, item.flow_name || "", ...(item.reads || []), ...item.attention.map(reason => reason.flow_name)]
            .some(value => value.toLowerCase().includes(text));
    }

    // One list's rows for the owner shown and the search, what needs someone first.
    function rows(data, group) {
        const text = needle();
        const list = everything(data).filter(item => groupOf(item) === group && shownFor(item.owner_ids) && matches(item, text));
        const read = SORTS[state.sort];
        return list.sort((a, b) => {
            if (state.sort === "flag") return (flagged(b) - flagged(a)) || a.name.localeCompare(b.name);
            const left = read(a), right = read(b);
            if (left === null || right === null) return (left === null) - (right === null) || a.name.localeCompare(b.name);
            const order = left < right ? -1 : left > right ? 1 : a.name.localeCompare(b.name);
            return state.down ? -order : order;
        });
    }

    // Why a row needs someone, each reason leading to where it is dealt with.
    function reasonHtml(reason) {
        const issues = `${Number(reason.count)} data issue${reason.count === 1 ? "" : "s"}`;
        const text = reason.kind === "failed" ? "Flow failed" : reason.kind === "review" ? `${issues} to review` : `${issues} to fix`;
        return `<button type="button" class="ov-reason" data-reason="${reason.kind}" data-flow-owner="${reason.owner_id || ""}"${reason.html_report ? ' data-report="1"' : ""}>${text} · ${esc(reason.flow_name)}</button>`;
    }

    // A report's date comes from what it reads. A table or view has its own query: its answer, when it was
    // asked, and a button to ask again; or that it has none yet; or that it is left out on purpose.
    function upToHtml(item) {
        if (item.kind === "report") return item.data_up_to ? esc(upTo(item.data_up_to)) : '<span class="ov-dim">Not known</span>';
        if (item.up_to_state === "off") return '<span class="ov-dim">Not monitored</span>';
        if (item.up_to_state === "none") return `<a class="ov-set" href="#settings/dashboard" data-set="${item.source_id}">Set a query</a>`;
        const busy = state.reading.has(item.source_id);
        const value = item.data_up_to ? esc(upTo(item.data_up_to)) : item.up_to_state === "error" ? "" : '<span class="ov-dim">Not read yet</span>';
        const age = item.data_up_to && item.up_to_read_at ? `<span class="ov-age" title="When its query last ran">${esc(ago(item.up_to_read_at))}</span>` : "";
        const failed = item.up_to_state === "error" ? `<span class="ov-read-failed" title="${esc(item.up_to_error || "")}">Query failed</span>` : "";
        return `${value}${age}${failed}<button type="button" class="ov-read" data-read="${item.source_id}"${busy ? " disabled" : ""} title="Run its query now" aria-label="Read data up to for ${esc(item.name)} now">${busy ? "Reading…" : "Read"}</button>`;
    }

    // A report that reads many tables names the first three; the rest open on request, and
    // on their own when what is searched for is among them.
    const READS_SHOWN = 3;
    function readsHtml(item) {
        const all = item.reads || [];
        if (!all.length) return "";
        const more = all.length - READS_SHOWN;
        const sought = needle() !== "" && all.slice(READS_SHOWN).some(name => name.toLowerCase().includes(needle()));
        const open = state.readsOpen.has(item.id) || sought;
        const names = more > 0 && !open ? all.slice(0, READS_SHOWN) : all;
        const button = more > 0 && !sought
            ? ` <button type="button" class="ov-more" data-more="${Number(item.id)}" aria-expanded="${open}">${open ? "Show fewer" : `and ${more} more`}</button>`
            : "";
        return `<span class="ov-reads">Reads ${esc(names.join(", "))}${button}</span>`;
    }

    function rowHtml(item) {
        const cell = (value, source) => value
            ? `${esc(shown(value))}<span class="ov-age"${source ? ` title="${esc(source)}"` : ""}>${esc(ago(value))}</span>`
            : '<span class="ov-dim">Not known</span>';
        const reads = readsHtml(item);
        return `<tr class="${flagged(item) ? "ov-flagged" : ""}">
            <td class="ov-name${item.kind === "report" ? " ov-report" : ""}">${esc(item.name)}${reads}</td>
            <td>${cell(item.last_refreshed, item.refreshed_from)}</td>
            <td class="ov-upto">${upToHtml(item)}</td>
            <td>${item.flow_name ? esc(item.flow_name) : ""}</td>
            <td>${esc(ownerNames(item))}</td>
            <td class="ov-reasons">${item.attention.map(reasonHtml).join("")}</td>
        </tr>`;
    }

    const OWNED = "A table belongs to the owner of the Flow that loads it, a materialized view to the owners of the tables it reads, "
        + "an HTML report to the owner of the Flow that refreshes it.";
    const NONE_YET = {
        report: "No HTML report is refreshed by a Flow yet. They are set up in Flows &gt; HTML Reports.",
        view: "No materialized view is known yet. They are listed after a scan, once the PostgreSQL connections are set in System &gt; Settings &gt; Connections.",
        table: "No table is known yet. They are listed after a scan, once the PostgreSQL connections are set in System &gt; Settings &gt; Connections.",
    };

    function tableHtml(data, group, refreshed) {
        const all = everything(data).filter(item => groupOf(item) === group);
        if (!all.length) return `<div class="empty-state">${NONE_YET[group]}</div>`;
        if (!all.some(item => shownFor(item.owner_ids))) {
            const chosen = owner();
            const whose = chosen === "none" ? "Every one of these has an owner." : `None of these belong to ${esc(nameOf(Number(chosen)) || "this user")}.`;
            return `<div class="empty-state">${whose} <button type="button" class="btn-sm btn-outline" data-owner="all">Show all</button></div>`;
        }
        const list = rows(data, group);
        const head = (key, label, title = "") =>
            `<th><button type="button" data-sort="${key}"${title ? ` title="${title}"` : ""}>${label}${state.sort === key ? (state.down ? " ↓" : " ↑") : ""}</button></th>`;
        return `<div class="ov-table-wrap"><table class="ov-table"><thead><tr>
            ${head("name", "Name")}${head("refreshed", refreshed)}${head("up_to", "Data up to")}${head("flow", "Flow")}${head("owner", "Owner", OWNED)}<th>Needs attention</th>
            </tr></thead><tbody>${list.map(rowHtml).join("") || '<tr><td colspan="6" class="ov-dim">Nothing matches.</td></tr>'}</tbody></table></div>`;
    }

    // A list under its heading: how many it holds for the owner shown and, in red, how many need someone.
    function groupHtml(data, [group, label, refreshed]) {
        const list = rows(data, group);
        const need = list.filter(flagged).length;
        // While something is searched for, the lists that hold a match are open.
        const open = needle() ? list.length > 0 : openGroups().has(group);
        return `<div class="ov-group">
            <button type="button" class="ov-group-head" data-toggle="${group}" aria-expanded="${open}" aria-controls="ov-group-${group}">
                <span class="ov-caret" aria-hidden="true">${open ? "▾" : "▸"}</span><span class="ov-group-name">${label}</span>
                <span class="ov-group-count">${list.length}</span>
                ${need ? `<span class="ov-need"><b>${need}</b> need${need === 1 ? "s" : ""} attention</span>` : ""}
            </button>
            <div id="ov-group-${group}"${open ? "" : " hidden"}>${open ? tableHtml(data, group, refreshed) : ""}</div>
        </div>`;
    }

    const groupsHtml = data => GROUPS.map(group => groupHtml(data, group)).join("");

    // One line under the search, only when something needs saying.
    function noteHtml(objects) {
        if (state.note) return `<span class="ov-note ov-error">${esc(state.note)}</span>`;
        const hidden = objects.hidden_databases || [];
        if (!hidden.length) return "";
        return `<span class="ov-note">Not listed: ${esc(hidden.join(", "))}. <a href="#settings/dashboard">Settings &gt; Dashboard</a></span>`;
    }

    function checkedText(objects) {
        return objects.checked_at ? `Last refreshed checked ${ago(objects.checked_at)}` : "";
    }

    // Read all is offered once at least one table or view has a query to run.
    const anyQuery = objects => objects.items.some(item => ["value", "error", "pending"].includes(item.up_to_state));

    function sectionHtml(data) {
        const objects = data.objects;
        return `<section class="ov-section" id="ov-objects">
            <div class="ov-head">
                <input type="search" id="ov-search" placeholder="Find a report, view, table or Flow" aria-label="Find a report, view, table or Flow" value="${esc(state.text)}">
                <span class="ov-spacer"></span>
                <span class="ov-note" id="ov-checked">${checkedText(objects)}</span>
                <button type="button" class="btn-sm btn-outline" id="ov-refresh" title="Run every data up to query now"${anyQuery(objects) ? "" : " hidden"}>Read all</button></div>
            <div id="ov-notes">${noteHtml(objects)}</div>
            <div id="ov-table">${groupsHtml(data)}</div>
        </section>`;
    }

    function redraw() {
        if (!el("ov-table")) return;
        const objects = state.data.objects;
        // A heading that had the keyboard keeps it.
        const active = document.activeElement;
        const held = active && el("ov-table").contains(active) ? active.dataset.toggle : "";
        const more = active && el("ov-table").contains(active) ? active.dataset.more : "";
        el("ov-table").innerHTML = groupsHtml(state.data);
        if (held) document.querySelector(`[data-toggle="${held}"]`)?.focus();
        if (more) document.querySelector(`[data-more="${more}"]`)?.focus();
        el("ov-notes").innerHTML = noteHtml(objects);
        el("ov-checked").textContent = checkedText(objects);
        el("ov-refresh").hidden = !anyQuery(objects);
    }

    function toggle(group) {
        const opened = openGroups();
        if (opened.has(group)) opened.delete(group); else opened.add(group);
        try { localStorage.setItem(OPEN_KEY, JSON.stringify([...opened])); } catch (_) { /* storage is off */ }
        redraw();
        document.querySelector(`[data-toggle="${group}"]`)?.focus();
    }

    // The Flows list, on the failed Flows of the owner shown here; a failed report refresh is on
    // the HTML Reports tab instead, so that is opened when the failure is one.
    function openFailedFlows(everyone = false, reports = false) {
        const chosen = everyone ? "all" : owner();
        window._flowShowFailed(chosen === "none" ? "unassigned" : chosen, reports);
    }

    // The failed Flows of the owner shown: the list when any of them is in it, else the reports.
    function openFailedTile() {
        const flows = state.data.failed_flows.flows.filter(flow => shownFor(flow.owner_id ? [flow.owner_id] : []));
        openFailedFlows(false, flows.length > 0 && flows.every(flow => flow.html_report));
    }

    // A reason on a row: the failed Flow in the Flows list, or its cards below. A view can need
    // someone because of another person's Flow, so the owner shown widens when it has to.
    function openReason(button) {
        const mine = shownFor(button.dataset.flowOwner ? [Number(button.dataset.flowOwner)] : []);
        if (button.dataset.reason === "failed") { openFailedFlows(!mine, button.dataset.report === "1"); return; }
        if (!mine) showOwner("all");
        openCards(button.dataset.reason === "fix" ? "wrong" : "open");
    }

    function openCards(view) {
        window.DataValidation.show(view);
        el("data-issues").scrollIntoView({ behavior: "smooth", block: "start" });
    }

    function redrawTiles() {
        const counts = window.DataValidation.counts();
        if (el("ov-tiles") && counts) el("ov-tiles").innerHTML = tilesHtml(state.data, counts);
    }

    const seen = counts => (counts ? `${counts.open}/${counts.wrong}` : "");

    // The cards changed: the numbers follow at once, and what needs attention in the lists is read again.
    function issuesChanged() {
        const counts = window.DataValidation.counts();
        redrawTiles();
        if (!counts || seen(counts) === state.seen) return;
        state.seen = seen(counts);
        reload().catch(() => { /* the next round reads it */ });
    }

    // Another owner: the numbers and the table follow at once, the cards as soon as they are read.
    function showOwner(value) {
        if (el("ov-owner")) el("ov-owner").value = value;
        const cards = window.DataValidation.setOwner(value);
        redrawTiles();
        redraw();
        return cards;
    }

    async function reload() {
        state.data = await api("/api/overview");
        redrawTiles();
        if (document.activeElement !== el("ov-search")) redraw();
    }

    async function readNow() {
        if (state.busy) return;
        state.busy = true;
        const button = el("ov-refresh");
        button.disabled = true;
        button.textContent = "Reading…";
        state.note = "";
        try {
            state.data = await apiPost("/api/overview/refresh");
            redrawTiles();
        } catch (error) {
            state.note = `Not read. ${error.message}`;
        } finally {
            state.busy = false;
            if (el("ov-refresh")) { button.disabled = false; button.textContent = "Read all"; redraw(); }
        }
    }

    // One table or view: run its query, then show what it gave on its row.
    async function readOne(sourceId) {
        if (state.reading.has(sourceId)) return;
        state.reading.add(sourceId);
        state.note = "";
        redraw();
        try {
            const answer = await apiPost(`/api/overview/up-to/${sourceId}/read`);
            const item = state.data.objects.items.find(row => row.source_id === sourceId);
            if (item) {
                Object.assign(item, { data_up_to: answer.data_up_to, up_to_state: answer.state, up_to_error: answer.error,
                    up_to_read_at: answer.read_at });
            }
        } catch (error) {
            state.note = `Not read. ${error.message}`;
        } finally {
            state.reading.delete(sourceId);
            if (el("ov-table")) redraw();
        }
    }

    function poll() {
        clearTimeout(state.timer);
        state.timer = setTimeout(async () => {
            if (!el("ov-table")) return;
            if (!document.hidden && !state.busy) { try { await reload(); } catch (_) { /* next round */ } }
            poll();
        }, 60000);
    }

    // The reports below the overview are loaded apart from it, so a failure here leaves them usable.
    async function render() {
        let data, issues;
        try {
            [data, issues] = await Promise.all([api("/api/overview"), window.DataValidation.render()]);
        } catch (error) {
            state.data = null;
            return `<div class="ov-page" id="ov-failed"><span class="ov-note ov-error" role="alert">Flows, tables and data issues could not be loaded. ${esc(error.message)}</span>
                <button type="button" class="btn-sm btn-outline" id="ov-retry">Try again</button></div>`;
        }
        state.data = data;
        // A user who has since been removed cannot be shown: everything is.
        if (!["all", "none"].includes(owner()) && !data.people.some(person => String(person.id) === owner())) {
            await window.DataValidation.setOwner("all");
            issues = await window.DataValidation.render();
        }
        state.seen = seen(window.DataValidation.counts());
        return `<div class="ov-page">
            <div class="ov-top">${ownerHtml(data.people)}</div>
            <div class="ov-tiles" id="ov-tiles">${tilesHtml(data, window.DataValidation.counts())}</div>
            ${sectionHtml(data)}
            ${issues}
        </div>`;
    }

    async function retry(button) {
        if (button.disabled) return;
        button.disabled = true;
        const html = await render();
        const failed = el("ov-failed");
        if (!failed) return;        // the page was left meanwhile
        failed.outerHTML = html;
        bind();
    }

    function bind() {
        const again = el("ov-retry");
        if (again) { again.addEventListener("click", () => retry(again)); return; }
        window.DataValidation.bind(issuesChanged);
        el("ov-tiles").addEventListener("click", event => {
            const tile = event.target.closest("[data-tile]");
            if (!tile) return;
            if (tile.dataset.tile === "flows") openFailedTile();
            else openCards(tile.dataset.tile);
        });
        const section = el("ov-objects");
        section.addEventListener("click", event => {
            const sort = event.target.closest("[data-sort]");
            if (event.target.id === "ov-refresh") { readNow(); return; }
            // Settings opens on the query of the table the link was clicked on.
            const set = event.target.closest("[data-set]");
            if (set) window.settingsUpToAsked = Number(set.dataset.set);
            const read = event.target.closest("[data-read]");
            if (read) { readOne(Number(read.dataset.read)); return; }
            const other = event.target.closest("[data-owner]");
            if (other) { showOwner(other.dataset.owner); return; }
            const group = event.target.closest("[data-toggle]");
            if (group) { toggle(group.dataset.toggle); return; }
            const reason = event.target.closest("[data-reason]");
            if (reason) { openReason(reason); return; }
            const more = event.target.closest("[data-more]");
            if (more) {
                const id = Number(more.dataset.more);
                if (state.readsOpen.has(id)) state.readsOpen.delete(id); else state.readsOpen.add(id);
                redraw();
                return;
            }
            if (!sort) return;
            state.down = state.sort === sort.dataset.sort ? !state.down : false;
            state.sort = sort.dataset.sort;
            redraw();
        });
        el("ov-search").addEventListener("input", event => { state.text = event.target.value; redraw(); });
        el("ov-owner").addEventListener("change", event => { showOwner(event.target.value); });
        poll();
    }

    function dispose() {
        clearTimeout(state.timer);
        state.timer = null;
        window.DataValidation.dispose();
    }

    return { render, bind, dispose, upTo, _test: { upToHtml, readOne, state, tilesHtml, groupsHtml, groupHtml, tableHtml, rowHtml, rows, noteHtml, ownerHtml, ago, shown } };
})();
