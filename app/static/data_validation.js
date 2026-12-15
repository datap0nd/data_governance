// Data validation: what the checks on succeeded Flow runs found, for a person
// to accept or mark wrong. The list follows new runs while the page is open.
window.DataValidation = (() => {
    const OWNER_KEY = "dv-owner";
    const VIEWS = [["open", "To review"], ["wrong", "Wrong"], ["closed", "Closed"]];
    const DONE = { accept: "Accepted", wrong: "Marked wrong", fixed: "Marked fixed", reopen: "Back in To review" };
    const state = { view: "open", owner: "all", data: null, busy: new Set(), timer: null, undo: null, drawn: "" };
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
            `<button type="button" class="btn-sm ${cls}" data-decision="${decision}">${label}</button>`;
        if (issue.status === "open") return button("accept", "Accept", "btn-outline dv-accept") + button("wrong", "Wrong", "btn-red");
        if (issue.status === "wrong") return button("reopen", "Back to review", "btn-outline") + button("fixed", "Fixed", "btn-green");
        return button("reopen", "Reopen", "btn-outline");
    }

    function issueHtml(issue) {
        const meta = [issue.flow_name, issue.owner_name || "No owner", time(issue.run_at)];
        if (issue.seen_count > 1) meta.push(`${issue.seen_count} runs`);
        const decided = issue.status === "open" ? "" :
            `<span class="dv-decided">${esc({ accepted: "Accepted", wrong: "Wrong", fixed: "Fixed" }[issue.status])}`
            + `${issue.decided_by ? ` · ${esc(issue.decided_by)}` : ""} · ${esc(time(issue.decided_at))}</span>`;
        const folders = (issue.folders || []).map((folder, index) =>
            `<span class="dv-folder"><span>${esc(folder.label)}</span>`
            + `<button type="button" class="dv-path" data-folder="${index}" title="Open this folder, or copy its path">${esc(folder.path)}</button></span>`).join("");
        const query = issue.query ? `<div class="dv-query"><span>${esc(issue.query.database || "SQL")}</span>`
            + `<pre>${esc(issue.query.text)}</pre>`
            + `<button type="button" class="btn-sm btn-outline" data-copy-query>Copy</button></div>` : "";
        return `<article class="dv-issue" data-id="${Number(issue.id)}">
            <div class="dv-head"><h2>${esc(issue.title)}</h2><span class="dv-meta">${meta.filter(Boolean).map(esc).join(" · ")}</span></div>
            <p class="dv-reason">${reasonHtml(issue)}</p>
            <div class="dv-links">${folders}<a href="/flow-runs/${Number(issue.run_id)}" target="_blank" rel="noopener">Run log</a></div>
            ${query}
            <div class="dv-foot">${decided}<span class="dv-error" role="alert"></span><span class="dv-buttons">${actionsHtml(issue)}</span></div>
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
        return data.issues.length ? data.issues.map(issueHtml).join("")
            : `<div class="empty-state dv-empty">${esc(emptyText(data))}</div>`;
    }

    function ownerOptions(data) {
        const owners = data.owners || [];
        const known = owners.some(owner => String(owner.id ?? "none") === state.owner);
        const option = (value, label) => `<option value="${esc(value)}"${value === state.owner ? " selected" : ""}>${esc(label)}</option>`;
        return option("all", "Everyone")
            + owners.map(owner => option(String(owner.id ?? "none"), `${owner.name || "No owner"} (${owner.open})`)).join("")
            + (state.owner !== "all" && !known ? option(state.owner, "Selected owner (0)") : "");
    }

    function tabsHtml(data) {
        return VIEWS.map(([view, label]) => {
            const count = view === "closed" ? "" : ` <span class="dv-count">${Number(data.counts[view] || 0)}</span>`;
            return `<button type="button" role="tab" aria-selected="${view === state.view}" data-view="${view}">${label}${count}</button>`;
        }).join("");
    }

    function pageHtml(data) {
        return `<div class="dv-page">
            <div class="page-header dv-header"><h1>Data validation</h1>
                <label class="dv-owner">Owner <select id="dv-owner">${ownerOptions(data)}</select></label></div>
            <div class="dv-bar"><div class="dv-tabs" role="tablist" id="dv-tabs">${tabsHtml(data)}</div>
                <div class="dv-notice" id="dv-notice" role="status"></div></div>
            <div id="dv-list">${listHtml(data)}</div>
        </div>`;
    }

    const el = id => document.getElementById(id);

    async function load() {
        const query = `view=${state.view}${state.owner === "all" ? "" : `&owner=${encodeURIComponent(state.owner)}`}`;
        return api(`/api/validation/issues?${query}`);
    }

    function badge(count) {
        const node = el("nav-validation-count");
        if (!node) return;
        node.textContent = count > 99 ? "99+" : String(count);
        node.hidden = !count;
    }

    async function refreshBadge() {
        try { badge((await api("/api/validation/count")).open); } catch (_) { /* the badge is a convenience */ }
    }

    // Redraw from fresh data. The list is replaced only when it changed, and
    // never while a decision is on its way, so nothing moves under the mouse.
    function draw(data, force = false) {
        state.data = data;
        badge(data.counts.open);
        if (!el("dv-list")) return;
        el("dv-tabs").innerHTML = tabsHtml(data);
        if (document.activeElement !== el("dv-owner")) el("dv-owner").innerHTML = ownerOptions(data);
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
        state.owner = localStorage.getItem(OWNER_KEY) || "all";
        state.data = await load();
        state.drawn = listHtml(state.data);
        return pageHtml(state.data);
    }

    function bind() {
        badge(state.data.counts.open);
        const page = document.querySelector(".dv-page");
        page.addEventListener("click", event => {
            const card = event.target.closest(".dv-issue");
            const tab = event.target.closest("[data-view]");
            if (event.target.id === "dv-undo") { undo(); return; }
            if (tab) {
                if (tab.dataset.view === state.view) return;
                state.view = tab.dataset.view;
                notice("");
                reload(true).catch(error => notice(`Could not load. ${error.message}`));
                return;
            }
            if (!card) return;
            const decision = event.target.closest("[data-decision]");
            const folder = event.target.closest("[data-folder]");
            if (decision) decide(card, decision.dataset.decision);
            else if (folder) openFolder(card, Number(folder.dataset.folder));
            else if (event.target.closest("[data-copy-query]")) copy(card.querySelector(".dv-query pre").textContent, "Query copied.");
        });
        el("dv-owner").addEventListener("change", event => {
            state.owner = event.target.value;
            localStorage.setItem(OWNER_KEY, state.owner);
            reload(true).catch(error => notice(`Could not load. ${error.message}`));
        });
        poll();
    }

    function dispose() { clearTimeout(state.timer); state.timer = null; }

    return { render, bind, dispose, refreshBadge, _test: { state, issueHtml, pageHtml, listHtml, reasonHtml, time } };
})();

// The count beside the menu entry, on every page.
document.addEventListener("DOMContentLoaded", () => {
    window.DataValidation.refreshBadge();
    setInterval(() => { if (!document.hidden) window.DataValidation.refreshBadge(); }, 60000);
});
