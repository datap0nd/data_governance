// Data issues on the dashboard: what the checks on succeeded Flow runs found, one
// card each, for a person to accept or mark wrong. The cards follow new runs
// while the page is open.
window.DataValidation = (() => {
    const OWNER_KEY = "dashboard-owner";
    const VIEWS = [["open", "To review"], ["wrong", "Wrong"], ["closed", "Closed"]];
    const DONE = { accept: "Accepted", wrong: "Marked wrong", fixed: "Marked fixed", reopen: "Back in To review" };
    const state = { view: "open", owner: "all", data: null, busy: new Set(), timer: null, undo: null, drawn: "", changed: null };
    const when = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Dubai", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
    });

    function time(value) {
        if (!value) return "";
        const instant = new Date(/[zZ]|[+-]\d\d:\d\d$/.test(value) ? value : `${value}Z`);
        return Number.isNaN(instant.getTime()) ? "" : when.format(instant);
    }

    // The reason with the words that state what looks wrong marked.
    function reasonHtml(issue) {
        const reason = String(issue.reason || ""), mark = String(issue.mark || "");
        const at = mark ? reason.indexOf(mark) : -1;
        if (at < 0) return esc(reason);
        return `${esc(reason.slice(0, at))}<mark>${esc(mark)}</mark>${esc(reason.slice(at + mark.length))}`;
    }

    function actionsHtml(issue) {
        const button = (decision, label, cls) =>
            `<button type="button" class="${cls}" data-decision="${decision}">${label}</button>`;
        // As on a swipe card: no on the left, yes on the right.
        if (issue.status === "open") return button("wrong", "Wrong", "dv-no") + button("accept", "Accept", "dv-yes");
        if (issue.status === "wrong") return button("reopen", "Back to review", "dv-plain") + button("fixed", "Fixed", "dv-yes");
        return button("reopen", "Reopen", "dv-plain");
    }

    const share = (value, most) => Math.max(1.5, Math.min(100, most > 0 ? (Number(value) / most) * 100 : 0));

    // The picture at the top of a card: the suspect figure beside what it is compared with.
    function visualHtml(visual) {
        if (!visual) return "";
        if (visual.kind === "bars") {
            const most = Math.max(...visual.bars.map(bar => Number(bar.value) || 0));
            return `<div class="dv-visual dv-bars">${visual.bars.map(bar =>
                `<div class="dv-bar-row${bar.suspect ? " dv-suspect" : ""}"><span class="dv-bar-label">${esc(bar.label)}</span>`
                + `<span class="dv-bar-value">${esc(bar.text)}</span>`
                + `<span class="dv-bar-track"><span style="width:${share(bar.value, most).toFixed(1)}%"></span></span></div>`).join("")}</div>`;
        }
        if (visual.kind === "runs") {
            const most = Math.max(...visual.bars.map(bar => Number(bar.value) || 0));
            const earlier = visual.bars.filter(bar => !bar.suspect);
            const last = visual.bars[visual.bars.length - 1];
            return `<div class="dv-visual dv-runs"><div class="dv-columns">${visual.bars.map(bar =>
                `<span class="dv-column${bar.suspect ? " dv-suspect" : ""}" title="${esc(bar.suspect ? bar.label : time(bar.label))}: ${esc(bar.text)}">`
                + `<span style="height:${share(bar.value, most).toFixed(1)}%"></span></span>`).join("")}</div>`
                + `<div class="dv-runs-legend"><span>Last ${earlier.length} runs</span><span class="dv-suspect">This run: ${esc(last.text)}</span></div></div>`;
        }
        if (visual.kind === "count") {
            const usual = Number(visual.usual) || 0, have = Number(visual.have) || 0;
            const boxes = usual <= 30 ? `<div class="dv-boxes">${Array.from({ length: usual }, (_, index) =>
                `<span class="${index < have ? "" : "dv-missing"}"></span>`).join("")}</div>` : "";
            return `<div class="dv-visual dv-count-visual"><div class="dv-big"><strong>${have}</strong> of ${usual} files</div>${boxes}</div>`;
        }
        if (visual.kind === "same") {
            const names = visual.names.map(name => `<span class="dv-file">${esc(name)}</span>`).join('<span class="dv-equals">=</span>');
            return `<div class="dv-visual dv-same">${names}${visual.more ? `<span class="dv-more">+${Number(visual.more)} more</span>` : ""}</div>`;
        }
        return "";
    }

    function issueHtml(issue) {
        const meta = [issue.owner_name || "No owner", time(issue.run_at)];
        if (issue.seen_count > 1) meta.push(`${issue.seen_count} runs`);
        const decided = issue.status === "open" ? "" :
            `<div class="dv-decided">${esc({ accepted: "Accepted", wrong: "Wrong", fixed: "Fixed" }[issue.status])}`
            + `${issue.decided_by ? ` · ${esc(issue.decided_by)}` : ""} · ${esc(time(issue.decided_at))}</div>`;
        const folders = (issue.folders || []).map((folder, index) =>
            `<button type="button" class="dv-chip" data-folder="${index}" title="${esc(folder.path)}">${esc(folder.label)}</button>`).join("");
        const query = issue.query
            ? `<button type="button" class="dv-chip" data-copy-query title="${esc(issue.query.text)}">Copy SQL${issue.query.table ? ` · ${esc(issue.query.table)}` : ""}</button>` : "";
        return `<article class="dv-issue" data-id="${Number(issue.id)}">
            ${visualHtml(issue.visual)}
            <div class="dv-body">
                <h3>${esc(issue.title)}</h3>
                <div class="dv-flow">${esc(issue.flow_name)}</div>
                <div class="dv-meta">${meta.filter(Boolean).map(esc).join(" · ")}</div>
                <p class="dv-reason">${reasonHtml(issue)}</p>
                <div class="dv-links">${folders}<a class="dv-chip" href="/flow-runs/${Number(issue.run_id)}" target="_blank" rel="noopener">Run log</a>${query}</div>
                ${decided}
            </div>
            <div class="dv-error" role="alert"></div>
            <div class="dv-buttons">${actionsHtml(issue)}</div>
        </article>`;
    }

    function emptyText(data) {
        if (state.view === "wrong") return "Nothing is marked wrong.";
        if (state.view === "closed") return "Nothing has been accepted or fixed yet.";
        if (state.owner !== "all" && data.counts.open) return "Nothing to review for this owner.";
        return data.runs_checked
            ? "Nothing to review. Each Flow run is checked when it succeeds."
            : "No run has been checked yet. Each Flow run is checked when it succeeds.";
    }

    function listHtml(data) {
        return data.issues.length ? `<div class="dv-grid">${data.issues.map(issueHtml).join("")}</div>`
            : `<div class="empty-state dv-empty">${esc(emptyText(data))}</div>`;
    }

    function tabsHtml(data) {
        return VIEWS.map(([view, label]) => {
            const count = view === "closed" ? "" : ` <span class="dv-count">${Number(data.counts[view] || 0)}</span>`;
            return `<button type="button" role="tab" aria-selected="${view === state.view}" data-view="${view}">${label}${count}</button>`;
        }).join("");
    }

    function sectionHtml(data) {
        return `<section class="dv-page" id="data-issues">
            <div class="dv-header"><h2>Data issues</h2>
                <div class="dv-tabs" role="tablist" id="dv-tabs">${tabsHtml(data)}</div></div>
            <div class="dv-notice" id="dv-notice" role="status"></div>
            <div id="dv-list">${listHtml(data)}</div>
        </section>`;
    }

    const el = id => document.getElementById(id);

    // Whose Flows the dashboard shows: a person's id, "none" for Flows without an owner, or "all".
    // It opens on the person using this browser; another choice holds while the tab stays open.
    async function chosenOwner() {
        await window._currentUserReady;
        let stored = null;
        try { stored = sessionStorage.getItem(OWNER_KEY); } catch (_) { /* storage is off */ }
        const me = window._currentUser?.person_id;
        return stored || (me ? String(me) : "all");
    }

    const ownerQuery = owner => (owner === "all" ? "" : `owner=${encodeURIComponent(owner)}`);

    async function load() {
        const owner = ownerQuery(state.owner);
        return api(`/api/validation/issues?view=${state.view}${owner ? `&${owner}` : ""}`);
    }

    function badge(count) {
        const node = el("nav-validation-count");
        if (!node) return;
        node.textContent = count > 99 ? "99+" : String(count);
        node.hidden = !count;
    }

    // The same number as "Data issues to review" on the dashboard, so it follows the owner shown there.
    async function refreshBadge() {
        try {
            const owner = ownerQuery(await chosenOwner());
            badge((await api(`/api/validation/count${owner ? `?${owner}` : ""}`)).open);
        } catch (_) { /* the badge is a convenience */ }
    }

    // Redraw from fresh data. The list is replaced only when it changed, and
    // never while a decision is on its way, so nothing moves under the mouse.
    function draw(data, force = false) {
        state.data = data;
        badge(data.counts.open);
        if (state.changed) state.changed();
        if (!el("dv-list")) return;
        el("dv-tabs").innerHTML = tabsHtml(data);
        const html = listHtml(data);
        if (!force && (html === state.drawn || state.busy.size)) return;
        state.drawn = html;
        el("dv-list").innerHTML = html;
    }

    async function reload(force = false) {
        const view = state.view, owner = state.owner;
        const data = await load();
        if (view === state.view && owner === state.owner) draw(data, force);
    }

    function notice(text, undo = null) {
        const node = el("dv-notice");
        if (!node) return;
        state.undo = undo;
        node.innerHTML = text ? `${esc(text)}${undo ? ' <button type="button" class="dv-undo" id="dv-undo">Undo</button>' : ""}` : "";
    }

    async function decide(card, decision) {
        const id = Number(card.dataset.id);
        if (state.busy.has(id)) return;
        const issue = state.data.issues.find(item => item.id === id);
        state.busy.add(id);
        card.classList.add("dv-leaving");
        card.querySelectorAll("button").forEach(button => { button.disabled = true; });
        card.querySelector(".dv-error").textContent = "";
        try {
            await apiPostJson(`/api/validation/issues/${id}/decision`, { decision });
            state.busy.delete(id);
            notice(`${DONE[decision]}: ${issue.title} · ${issue.flow_name}`, decision === "reopen" ? null : { id });
            await reload(true);
        } catch (error) {
            // The card stays, with the reason beside its buttons.
            state.busy.delete(id);
            card.classList.remove("dv-leaving");
            card.querySelectorAll("button").forEach(button => { button.disabled = false; });
            card.querySelector(".dv-error").textContent = `Not saved. ${error.message}`;
        }
    }

    async function undo() {
        const target = state.undo;
        if (!target) return;
        el("dv-undo").disabled = true;
        try {
            await apiPostJson(`/api/validation/issues/${target.id}/decision`, { decision: "reopen" });
            notice("Back in To review.");
            await reload(true);
        } catch (error) {
            notice(`Not undone. ${error.message}`);
        }
    }

    async function copy(text, done) {
        try { await navigator.clipboard.writeText(text); toast(done); }
        catch (_) { window.prompt("Copy:", text); }
    }

    async function openFolder(card, index) {
        try {
            const result = await apiPost(`/api/validation/issues/${Number(card.dataset.id)}/folders/${index}/open`);
            if (result.opened) toast("Folder opened on this PC.");
            else await copy(result.path, "Path copied. Paste it into File Explorer.");
        } catch (error) { toast(error.message); }
    }

    function poll() {
        clearTimeout(state.timer);
        state.timer = setTimeout(async () => {
            if (!el("dv-list")) return;
            if (!document.hidden && !state.busy.size) { try { await reload(); } catch (_) { /* next round */ } }
            poll();
        }, 30000);
    }

    async function render() {
        state.owner = await chosenOwner();
        state.data = await load();
        state.drawn = listHtml(state.data);
        return sectionHtml(state.data);
    }

    // The dashboard's Owner box: the cards and their counts follow it.
    function setOwner(owner) {
        state.owner = owner;
        try { sessionStorage.setItem(OWNER_KEY, owner); } catch (_) { /* storage is off */ }
        notice("");
        return reload(true).catch(error => notice(`Could not load. ${error.message}`));
    }

    function show(view) {
        if (view === state.view) return;
        state.view = view;
        notice("");
        reload(true).catch(error => notice(`Could not load. ${error.message}`));
    }

    // ``changed`` is called whenever the counts may have moved, for the numbers at the top.
    function bind(changed = null) {
        state.changed = changed;
        badge(state.data.counts.open);
        const page = document.querySelector(".dv-page");
        page.addEventListener("click", event => {
            const card = event.target.closest(".dv-issue");
            const tab = event.target.closest("[data-view]");
            if (event.target.id === "dv-undo") { undo(); return; }
            if (tab) { show(tab.dataset.view); return; }
            if (!card) return;
            const decision = event.target.closest("[data-decision]");
            const folder = event.target.closest("[data-folder]");
            if (decision) decide(card, decision.dataset.decision);
            else if (folder) openFolder(card, Number(folder.dataset.folder));
            else if (event.target.closest("[data-copy-query]")) {
                const issue = state.data.issues.find(item => item.id === Number(card.dataset.id));
                if (issue?.query) copy(issue.query.text, "Query copied.");
            }
        });
        poll();
    }

    function dispose() { clearTimeout(state.timer); state.timer = null; state.changed = null; }

    return { render, bind, dispose, show, setOwner, owner: () => state.owner, refreshBadge, counts: () => state.data?.counts || null, _test: { state, issueHtml, sectionHtml, listHtml, reasonHtml, visualHtml, time } };
})();

// The count beside the menu entry, on every page.
document.addEventListener("DOMContentLoaded", () => {
    // After the page's own start-up, which asks who is using this browser.
    setTimeout(() => window.DataValidation.refreshBadge(), 0);
    setInterval(() => { if (!document.hidden) window.DataValidation.refreshBadge(); }, 60000);
});
