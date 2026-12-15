// Dashboard, top part: how many production Flows failed, every SQL table and
// materialized view with when it was last refreshed and how far its data goes,
// and the data issue cards (data_validation.js).
window.DataOverview = (() => {
    const state = { data: null, sort: "flag", down: false, text: "", kind: "all", timer: null, busy: false, open: null };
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

    function tilesHtml(data, counts) {
        const failed = data.failed_flows;
        const names = failed.flows.slice(0, 3).map(flow => flow.name).join(", ") + (failed.count > 3 ? ` +${failed.count - 3}` : "");
        const tile = (target, count, label, bad, detail = "") =>
            `<button type="button" class="ov-tile${bad ? " ov-bad" : ""}" data-tile="${target}">`
            + `<strong>${Number(count)}</strong><span>${label}</span>${detail ? `<small>${esc(detail)}</small>` : ""}</button>`;
        return tile("flows", failed.count, "Failed Flows in production", failed.count > 0, names)
            + tile("issues", counts.open, "Data issues to review", counts.open > 0)
            + tile("wrong", counts.wrong, "Marked wrong, not fixed", counts.wrong > 0);
    }

    const SORTS = {
        name: item => item.name.toLowerCase(),
        kind: item => item.kind,
        refreshed: item => instant(item.last_refreshed)?.getTime() ?? null,
        up_to: item => instant(item.data_up_to)?.getTime() ?? null,
        flow: item => (item.flow_name || "").toLowerCase() || null,
    };

    function flagged(item) { return Boolean(item.issues || item.flow_failed); }

    function rows(objects) {
        const needle = state.text.trim().toLowerCase();
        const list = objects.items.filter(item =>
            (state.kind === "all" || item.kind === state.kind)
            && (!needle || item.name.toLowerCase().includes(needle) || (item.flow_name || "").toLowerCase().includes(needle)));
        const read = SORTS[state.sort];
        return list.sort((a, b) => {
            if (state.sort === "flag") return (flagged(b) - flagged(a)) || a.name.localeCompare(b.name);
            const left = read(a), right = read(b);
            if (left === null || right === null) return (left === null) - (right === null) || a.name.localeCompare(b.name);
            const order = left < right ? -1 : left > right ? 1 : a.name.localeCompare(b.name);
            return state.down ? -order : order;
        });
    }

    function rowHtml(item) {
        const cell = (value, source) => value
            ? `${esc(shown(value))}<span class="ov-age"${source ? ` title="${esc(source)}"` : ""}>${esc(ago(value))}</span>`
            : '<span class="ov-dim">Not known</span>';
        const notes = [];
        if (item.flow_failed) notes.push("Flow failed");
        if (item.issues) notes.push(`${item.issues} data issue${item.issues === 1 ? "" : "s"}`);
        return `<tr class="${flagged(item) ? "ov-flagged" : ""}">
            <td class="ov-name">${esc(item.name)}</td>
            <td>${item.kind === "other" ? "" : `<span class="ov-kind${item.kind === "view" ? " ov-mv" : ""}">${item.kind === "view" ? "Materialized view" : "Table"}</span>`}</td>
            <td>${cell(item.last_refreshed, item.refreshed_from)}</td>
            <td>${item.data_up_to ? esc(shown(item.data_up_to)) : '<span class="ov-dim">Not known</span>'}</td>
            <td>${item.flow_name ? esc(item.flow_name) : ""}</td>
            <td>${notes.length ? `<span class="ov-flag">${esc(notes.join(" · "))}</span>` : ""}</td>
        </tr>`;
    }

    function tableHtml(objects) {
        if (!objects.items.length) {
            return '<div class="empty-state">No table or materialized view is known yet. They are listed after a scan, '
                + 'once the PostgreSQL connections are set in System &gt; Settings &gt; Connections.</div>';
        }
        const list = rows(objects);
        const head = (key, label) =>
            `<th><button type="button" data-sort="${key}">${label}${state.sort === key ? (state.down ? " ↓" : " ↑") : ""}</button></th>`;
        return `<div class="ov-table-wrap"><table class="ov-table"><thead><tr>
            ${head("name", "Name")}${head("kind", "Type")}${head("refreshed", "Last refreshed")}${head("up_to", "Data up to")}${head("flow", "Flow")}<th></th>
            </tr></thead><tbody>${list.map(rowHtml).join("") || '<tr><td colspan="6" class="ov-dim">Nothing matches.</td></tr>'}</tbody></table></div>`;
    }

    // One line under the heading, only when something needs saying.
    function noteHtml(objects) {
        if (objects.up_to_error) return `<span class="ov-note ov-error">Data up to was not read. ${esc(objects.up_to_error)}</span>`;
        if (!objects.up_to_configured) {
            return '<span class="ov-note">Data up to needs the super view script: '
                + '<a href="#settings/freshness">System &gt; Settings &gt; Freshness and alerts</a>.</span>';
        }
        return "";
    }

    // When each of the two dates was last read.
    function checkedText(objects) {
        return [objects.checked_at ? `Last refreshed checked ${ago(objects.checked_at)}` : "",
            objects.up_to_read_at ? `data up to read ${ago(objects.up_to_read_at)}` : ""].filter(Boolean).join(" · ");
    }

    function sectionHtml(objects) {
        const option = (value, label) => `<option value="${value}"${state.kind === value ? " selected" : ""}>${label}</option>`;
        return `<section class="ov-section" id="ov-objects">
            <div class="ov-head"><h2>Tables and materialized views</h2>
                <input type="search" id="ov-search" placeholder="Find a table or Flow" aria-label="Find a table or Flow" value="${esc(state.text)}">
                <select id="ov-kind" aria-label="Type">${option("all", "Tables and views")}${option("table", "Tables")}${option("view", "Materialized views")}</select>
                <span class="ov-spacer"></span>
                <span class="ov-note" id="ov-checked">${checkedText(objects)}</span>
                <button type="button" class="btn-sm btn-outline" id="ov-refresh"${objects.up_to_configured ? "" : " hidden"}>Read now</button></div>
            <div id="ov-notes">${noteHtml(objects)}</div>
            <div id="ov-table">${tableHtml(objects)}</div>
        </section>`;
    }

    function redraw() {
        if (!el("ov-table")) return;
        const objects = state.data.objects;
        el("ov-table").innerHTML = tableHtml(objects);
        el("ov-notes").innerHTML = noteHtml(objects);
        el("ov-checked").textContent = checkedText(objects);
        el("ov-refresh").hidden = !objects.up_to_configured;
    }

    function redrawTiles() {
        const counts = window.DataValidation.counts();
        if (el("ov-tiles") && counts) el("ov-tiles").innerHTML = tilesHtml(state.data, counts);
    }

    // The cards changed: the numbers follow at once, and the table's issue counts are read again.
    function issuesChanged() {
        const counts = window.DataValidation.counts();
        redrawTiles();
        if (!counts || counts.open === state.open) return;
        state.open = counts.open;
        reload().catch(() => { /* the next round reads it */ });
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
        try {
            state.data = await apiPost("/api/overview/refresh");
            redrawTiles();
            redraw();
        } catch (error) {
            el("ov-notes").innerHTML = `<span class="ov-note ov-error">Not read. ${esc(error.message)}</span>`;
        } finally {
            state.busy = false;
            if (el("ov-refresh")) { button.disabled = false; button.textContent = "Read now"; }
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
        state.open = window.DataValidation.counts()?.open ?? null;
        return `<div class="ov-page">
            <div class="ov-tiles" id="ov-tiles">${tilesHtml(data, window.DataValidation.counts())}</div>
            ${sectionHtml(data.objects)}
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
            if (tile.dataset.tile === "flows") { location.hash = "#flows"; return; }
            window.DataValidation.show(tile.dataset.tile === "wrong" ? "wrong" : "open");
            el("data-issues").scrollIntoView({ behavior: "smooth", block: "start" });
        });
        const section = el("ov-objects");
        section.addEventListener("click", event => {
            const sort = event.target.closest("[data-sort]");
            if (event.target.id === "ov-refresh") { readNow(); return; }
            if (!sort) return;
            state.down = state.sort === sort.dataset.sort ? !state.down : false;
            state.sort = sort.dataset.sort;
            redraw();
        });
        el("ov-search").addEventListener("input", event => { state.text = event.target.value; redraw(); });
        el("ov-kind").addEventListener("change", event => { state.kind = event.target.value; redraw(); });
        poll();
    }

    function dispose() {
        clearTimeout(state.timer);
        state.timer = null;
        window.DataValidation.dispose();
    }

    return { render, bind, dispose, _test: { state, tilesHtml, tableHtml, rowHtml, rows, noteHtml, ago, shown } };
})();
