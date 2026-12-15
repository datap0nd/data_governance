// ── Simple markdown renderer ──

function renderMd(text) {
    if (!text) return "";
    let html = text
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
        // headers
        .replace(/^### (.+)$/gm, "<h4>$1</h4>")
        .replace(/^## (.+)$/gm, "<h3 style='font-size:0.88rem;margin:0.4rem 0 0.25rem;color:var(--text)'>$1</h3>")
        // bold
        .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
        // tables
        .replace(/^\|(.+)\|$/gm, (m) => {
            const cells = m.split("|").filter(c => c.trim() !== "");
            if (cells.every(c => /^[\s-:]+$/.test(c))) return "<!--sep-->";
            return cells.map(c => `<td>${c.trim()}</td>`).join("");
        })
        // list items
        .replace(/^- (.+)$/gm, "<li>$1</li>")
        .replace(/^\d+\. (.+)$/gm, "<li>$1</li>");
    // Wrap consecutive <li> in <ul>
    html = html.replace(/((?:<li>.+<\/li>\n?)+)/g, "<ul>$1</ul>");
    // Wrap table rows
    html = html.replace(/((?:<td>.+<\/td>\n?)+)/g, (block) => {
        const rows = block.trim().split("\n").filter(r => r.trim() && !r.includes("<!--sep-->"));
        if (rows.length === 0) return "";
        const thead = `<tr>${rows[0].replace(/<td>/g, "<th>").replace(/<\/td>/g, "</th>")}</tr>`;
        const tbody = rows.slice(1).map(r => `<tr>${r}</tr>`).join("");
        return `<table>${thead}${tbody}</table>`;
    });
    html = html.replace(/<!--sep-->\n?/g, "");
    // Paragraphs
    html = html.split("\n\n").map(p => {
        p = p.trim();
        if (!p || p.startsWith("<h") || p.startsWith("<ul") || p.startsWith("<table") || p.startsWith("<li")) return p;
        return `<p>${p}</p>`;
    }).join("\n");
    html = html.replace(/\n/g, " ").replace(/  +/g, " ");
    return html;
}


// ── Helpers ──

function esc(str) {
    if (str == null) return "";
    return String(str).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function fmtInt(value) {
    return Number(value || 0).toLocaleString();
}

function fmtRows(value) {
    if (value == null || value === "") return "-";
    const n = Number(value);
    if (!Number.isFinite(n)) return "-";
    return n.toLocaleString();
}

function rowCountHtml(value) {
    if (value == null || value === "") return '<span style="color:var(--text-dim)">-</span>';
    const n = Number(value);
    if (!Number.isFinite(n)) return '<span style="color:var(--text-dim)">-</span>';
    const cls = n === 0 ? "badge badge-red" : "badge badge-muted";
    const title = n === 0 ? "Latest probe found no data rows" : "Rows from latest probe";
    return `<span class="${cls}" title="${title}">${fmtInt(n)}</span>`;
}

function _getClientKey() {
    const keyName = "dg-client-key";
    let key = localStorage.getItem(keyName);
    if (!key) {
        key = (window.crypto && window.crypto.randomUUID)
            ? window.crypto.randomUUID()
            : `client-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        localStorage.setItem(keyName, key);
    }
    document.cookie = `dg_client_key=${encodeURIComponent(key)}; Path=/; Max-Age=34560000; SameSite=Lax`;
    return key;
}

function apiHeaders(extra = {}) {
    return { "X-Client-Key": _getClientKey(), ...extra };
}

async function apiError(res) {
    let detail = "";
    let validation = [];
    try {
        const payload = await res.json();
        if (typeof payload.detail === "string") detail = payload.detail;
        else if (Array.isArray(payload.detail)) {
            validation = payload.detail;
            detail = payload.detail.map(item => item.msg || item.message || "Invalid value").join("; ");
        }
    } catch (_) {}
    const error = new Error(detail || `API error: ${res.status}`);
    error.status = res.status;
    error.validation = validation;
    return error;
}

async function api(path) {
    const res = await fetch(path, { headers: apiHeaders() });
    if (!res.ok) throw await apiError(res);
    return res.json();
}

async function apiPost(path) {
    const res = await fetch(path, { method: "POST", headers: apiHeaders() });
    if (!res.ok) throw await apiError(res);
    return res.json();
}

async function apiPatch(path, body) {
    const res = await fetch(path, {
        method: "PATCH",
        headers: apiHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(body),
    });
    if (!res.ok) throw await apiError(res);
    return res.json();
}

async function apiPostJson(path, body) {
    const res = await fetch(path, {
        method: "POST",
        headers: apiHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(body),
    });
    if (!res.ok) throw await apiError(res);
    return res.json();
}

async function apiPostForm(path, body) {
    const res = await fetch(path, { method: "POST", headers: apiHeaders(), body });
    if (!res.ok) throw await apiError(res);
    return res.json();
}

async function apiPut(path, body) {
    const res = await fetch(path, {
        method: "PUT",
        headers: apiHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(body),
    });
    if (!res.ok) throw await apiError(res);
    return res.json();
}

async function apiDelete(path, body = null) {
    const res = await fetch(path, {
        method: "DELETE",
        headers: apiHeaders(body === null ? {} : { "Content-Type": "application/json" }),
        ...(body === null ? {} : { body: JSON.stringify(body) }),
    });
    if (!res.ok) throw await apiError(res);
    return res.json();
}

function $(sel) { return document.querySelector(sel); }
function $$(sel) { return document.querySelectorAll(sel); }

// PBI refresh overdue detection (mirrors backend logic)
const _PBI_WEEKDAYS = new Set(["monday","tuesday","wednesday","thursday","friday","saturday","sunday"]);
function _pbiScheduleDays(schedule) {
    if (!schedule) return 0;
    const dayPart = schedule.includes(" @ ") ? schedule.split(" @ ")[0] : schedule;
    return dayPart.split(",").filter(d => _PBI_WEEKDAYS.has(d.trim().toLowerCase())).length;
}
function _isPbiOverdue(r) {
    const dpw = _pbiScheduleDays(r.pbi_refresh_schedule);
    if (dpw === 0) return false;
    if (!r.pbi_last_refresh_at) return true;
    try {
        const last = new Date(r.pbi_last_refresh_at);
        const hours = (Date.now() - last.getTime()) / 3600000;
        return hours > (7 / dpw + 1) * 24;
    } catch (_) { return false; }
}

// Archive state per page (persisted in sessionStorage)
const _archiveShow = {};
function _isShowingArchived(page) {
    if (_archiveShow[page] === undefined) {
        _archiveShow[page] = sessionStorage.getItem("archive_" + page) === "1";
    }
    return _archiveShow[page];
}
function _toggleShowArchived(page) {
    _archiveShow[page] = !_isShowingArchived(page);
    sessionStorage.setItem("archive_" + page, _archiveShow[page] ? "1" : "0");
    return _archiveShow[page];
}
function _archiveToggleHtml(page) {
    const on = _isShowingArchived(page);
    return `<button class="btn-archive-toggle${on ? ' active' : ''}" id="btn-toggle-archived" data-page="${page}" title="Show/hide archived items">${on ? 'Hide Archived' : 'Show Archived'}</button>`;
}
function _archiveColDef(entityType) {
    return {
        key: "_archive", label: "", width: COL_W.xs, filterable: false, sortable: false,
        render: item => {
            const isArchived = item.archived;
            return `<button class="btn-archive-action" data-entity-type="${entityType}" data-entity-id="${item.id}" data-archived="${isArchived ? '1' : '0'}" title="${isArchived ? 'Unarchive' : 'Archive'}">${isArchived ? 'Restore' : 'Archive'}</button>`;
        },
    };
}
// Global event delegation for archive action buttons.
// Bound once on document so it survives tbody rebuilds from sort/filter.
let _archiveDelegated = false;
function _initArchiveDelegation() {
    if (_archiveDelegated) return;
    _archiveDelegated = true;
    document.addEventListener("click", async (e) => {
        const btn = e.target.closest(".btn-archive-action");
        if (!btn) return;
        e.stopPropagation();
        const entityType = btn.dataset.entityType;
        const entityId = btn.dataset.entityId;
        try {
            await apiPost(`/api/archive/${entityType}/${entityId}`);
            toast(btn.dataset.archived === "1" ? "Restored" : "Archived");
            if (typeof currentPage !== "undefined") navigate(currentPage);
        } catch (err) {
            toast("Failed: " + err.message);
        }
    });
}

function _bindArchiveButtons(reloadFn) {
    _initArchiveDelegation();
    const toggleBtn = document.getElementById("btn-toggle-archived");
    if (toggleBtn) {
        toggleBtn.addEventListener("click", () => {
            _toggleShowArchived(toggleBtn.dataset.page);
            reloadFn();
        });
    }
}

function statusBadge(status) {
    if (!status) return '<span class="badge badge-yellow">not probed</span>';
    const s = status.toLowerCase();
    if (s === "completed_with_warnings")
        return '<span class="badge badge-yellow">completed with warnings</span>';
    if (s === "fresh" || s === "healthy" || s === "current" || s === "pass" || s === "completed")
        return `<span class="badge badge-green">healthy</span>`;
    if (s === "stale" || s === "at risk" || s === "stale sources" || s === "warn" || s === "warning")
        return `<span class="badge badge-red">degraded</span>`;
    if (s === "outdated" || s === "degraded" || s === "outdated sources")
        return `<span class="badge badge-red">degraded</span>`;
    if (s === "error" || s === "fail" || s === "failed" || s === "critical")
        return `<span class="badge badge-red">${status}</span>`;
    if (s === "no_connection")
        return '<span class="badge badge-yellow">no connection</span>';
    if (s === "no_rule")
        return '<span class="badge badge-yellow" title="No freshness rule set for this source">no rule</span>';
    if (s === "unknown")
        return '<span class="badge badge-yellow">not probed</span>';
    return `<span class="badge badge-muted">${status}</span>`;
}

function _scanComponentLabel(key) {
    const labels = {
        core: "core discovery",
        postgres_dependencies: "PostgreSQL dependencies",
        postgres_schedules: "PostgreSQL schedules",
        usage: "usage synchronization",
        probe: "source probe",
        governance: "governance checks",
    };
    return labels[key] || String(key || "scan component").replaceAll("_", " ");
}

function _scanStatusHasWarning(status) {
    return ["completed_with_warnings", "warning", "warn", "failed", "error", "skipped"].includes(
        String(status || "").toLowerCase(),
    );
}

function _scanWarningLabels(scan) {
    const components = scan?.components;
    if (!components || typeof components !== "object" || Array.isArray(components)) return [];
    const affected = [];
    for (const [key, component] of Object.entries(components)) {
        if (!component || typeof component !== "object" || Array.isArray(component)) continue;
        const databaseWarnings = [];
        if (component.databases && typeof component.databases === "object" && !Array.isArray(component.databases)) {
            for (const [database, result] of Object.entries(component.databases)) {
                if (result && typeof result === "object" && _scanStatusHasWarning(result.status)) {
                    databaseWarnings.push(String(database));
                }
            }
        }
        if (databaseWarnings.length) {
            for (const database of databaseWarnings) {
                affected.push(`${_scanComponentLabel(key)} (${database})`);
            }
        } else if (_scanStatusHasWarning(component.status)) {
            affected.push(_scanComponentLabel(key));
        }
    }
    return [...new Set(affected)];
}

function _scanRunStatusHtml(scan) {
    const affected = _scanWarningLabels(scan);
    const detail = affected.length
        ? `<small style="display:block;color:var(--text-dim);margin-top:0.2rem">${affected.map(esc).join(", ")}</small>`
        : "";
    return `${statusBadge(scan?.status)}${detail}`;
}

function _scanCompletionToast(result, pbiMessage = "") {
    const counts = `${result?.reports_scanned ?? 0} reports, ${result?.sources_found ?? 0} sources`;
    const suffix = pbiMessage ? `; ${pbiMessage}` : "";
    if (String(result?.status || "").toLowerCase() === "completed_with_warnings") {
        const affected = _scanWarningLabels(result);
        const warning = affected.length ? affected.join(", ") : "one or more scan components";
        return `Scan completed with warnings (${warning}): ${counts}${suffix}`;
    }
    return `Scan complete: ${counts}${suffix}`;
}

function _scannerJobLabel(jobType) {
    const labels = {
        full_scan: "Full report scan",
        postgres_lineage: "PostgreSQL lineage recheck",
        source_probe: "Source freshness probe",
    };
    return labels[jobType] || String(jobType || "Scanner operation").replaceAll("_", " ");
}

function _scannerJobStatusHtml(job) {
    const status = String(job?.display_status || job?.status || "unknown").toLowerCase();
    if (status === "stale") return '<span class="badge badge-red">possibly stuck</span>';
    if (status === "running") return '<span class="badge badge-blue">running</span>';
    if (status === "queued") return '<span class="badge badge-yellow">queued</span>';
    if (status === "stopped") return '<span class="badge badge-muted">stopped</span>';
    return statusBadge(status);
}

function _scannerJobFailureDetails(job) {
    const databases = job?.result?.databases;
    if (!databases || typeof databases !== "object" || Array.isArray(databases)) return [];
    return Object.entries(databases)
        .filter(([, detail]) => detail && String(detail.status || "").toLowerCase() === "failed")
        .map(([database, detail]) => `${database} · ${detail.stage || "scan"}`);
}

function _scannerJobRepairDetails(job) {
    const postgres = job?.result?.components?.postgres_dependencies || job?.result || {};
    const repair = postgres?.report_identity_reconciliation;
    const issues = Array.isArray(repair?.issues) ? repair.issues : [];
    const labels = issues.slice(0, 5).map(issue => {
        const reason = String(issue?.reason_code || "unknown");
        if (reason === "unconfigured_catalog_endpoint") {
            const endpoint = [issue.server, issue.database].filter(Boolean).join("/");
            return `No catalog connection is configured for ${endpoint || "the report endpoint"}`;
        }
        const table = issue?.report_table_id != null ? `Report table #${issue.report_table_id}: ` : "";
        const reasons = {
            nonliteral_postgres_connection: "server or database is dynamic, so it was not matched",
            invalid_postgres_endpoint: "the PostgreSQL host or port is invalid",
            missing_report_source_expression: "its own source expression is missing from shared metadata",
            unresolved_postgres_relation: "the exact schema and table could not be read",
            ambiguous_exact_identity: "more than one exact catalog source exists",
            report_table_changed: "the report source changed during the recheck",
            deferred_relink_stale: "the exact target changed before it could be attached",
            catalog_not_completed: "the required catalog was not successfully scanned",
        };
        return table + (reasons[reason] || reason.replaceAll("_", " "));
    });
    if (issues.length > labels.length) {
        labels.push(`${issues.length - labels.length} more report source issue(s)`);
    }
    const issueEndpoints = new Set(issues
        .filter(issue => issue?.reason_code === "unconfigured_catalog_endpoint")
        .map(issue => [issue.server, issue.database].filter(Boolean).join("/")));
    for (const target of (Array.isArray(postgres?.unconfigured_catalog_targets)
        ? postgres.unconfigured_catalog_targets : []).slice(0, 3)) {
        const endpoint = [target?.server, target?.database].filter(Boolean).join("/");
        if (!issueEndpoints.has(endpoint)) {
            labels.push(`No catalog connection is configured for active source ${endpoint || "endpoint"}`);
        }
    }
    const unattempted = Array.isArray(postgres?.unattempted_catalog_targets)
        ? postgres.unattempted_catalog_targets : [];
    if (unattempted.length) {
        const target = unattempted[0];
        const endpoint = [target?.server, target?.database].filter(Boolean).join("/");
        labels.push(`Catalog target ${endpoint || "endpoint"} became active during this scan; rerun lineage`);
        if (unattempted.length > 1) labels.push(`${unattempted.length - 1} more new catalog target(s)`);
    }
    const cleanupFailures = Array.isArray(postgres?.superseded_cleanup_failures)
        ? postgres.superseded_cleanup_failures : [];
    if (cleanupFailures.length) {
        const target = cleanupFailures[0];
        const endpoint = [target?.server, target?.database].filter(Boolean).join("/");
        labels.push(`Obsolete query-change alerts could not be retired for ${endpoint || "a superseded catalog"}`);
    }
    const databases = postgres?.databases;
    if (databases && typeof databases === "object" && !Array.isArray(databases)) {
        const flowWarnings = Object.entries(databases).flatMap(([database, detail]) => {
            if (String(detail?.status || "").toLowerCase() === "superseded") return [];
            if (detail?.flow_reconciliation_error) {
                return [`Final Flow target matching failed in ${database}`];
            }
            const counts = detail?.flow_reconciliation;
            if (!counts || typeof counts !== "object" || Array.isArray(counts)) return [];
            const unresolved = Object.entries(counts)
                .filter(([status, count]) => !["confirmed", "disabled"].includes(status) && Number(count) > 0)
                .map(([status, count]) => `${Number(count)} ${status.replaceAll("_", " ")}`);
            return unresolved.length ? [`Flow targets in ${database}: ${unresolved.join(", ")}`] : [];
        });
        labels.push(...flowWarnings.slice(0, 3));
        if (flowWarnings.length > 3) {
            labels.push(`${flowWarnings.length - 3} more database(s) with unresolved Flow targets`);
        }
    }
    return labels;
}

function _scannerJobsHtml(jobs) {
    const rows = Array.isArray(jobs) ? jobs : [];
    const active = rows.filter(job => job.active);
    // Keep the live operation first without hiding the failure that prompted a
    // retry. Scanner is both a status surface and a short operational history.
    const recentTerminal = rows.filter(job => !job.active).slice(0, 5);
    const visible = [...active, ...recentTerminal];
    if (!visible.length) {
        return '<div class="empty-state">No scanner work has been recorded yet.</div>';
    }
    return visible.map(job => {
        const current = Number(job.progress_current);
        const total = Number(job.progress_total);
        const hasProgress = Number.isFinite(current) && Number.isFinite(total) && total > 0;
        const progress = hasProgress ? ` · ${Math.max(0, current)}/${total}` : "";
        const failures = _scannerJobFailureDetails(job);
        const repairDetails = _scannerJobRepairDetails(job);
        const stale = job.is_stale
            ? `<div class="scanner-job-stale">No heartbeat for ${Math.max(1, Math.floor((job.heartbeat_age_seconds || 0) / 60))} minutes. This operation may be stuck; use Stop Refresh Work before retrying.</div>`
            : "";
        return `<div class="scanner-job-row${job.active ? " scanner-job-active" : ""}">
            <div class="scanner-job-heading">
                <strong>${esc(_scannerJobLabel(job.job_type))}</strong>
                ${_scannerJobStatusHtml(job)}
                <span title="${formatDate(job.created_at)}">${timeAgo(job.created_at)}</span>
            </div>
            <div class="scanner-job-step">${esc(job.current_step || "Waiting for status")}${esc(progress)}</div>
            ${job.message ? `<div class="scanner-job-message">${esc(job.message)}</div>` : ""}
            ${failures.length ? `<div class="scanner-job-failures">Affected: ${failures.map(esc).join(", ")}</div>` : ""}
            ${repairDetails.length ? `<div class="scanner-job-repair">Lineage details: ${repairDetails.map(esc).join(" · ")}</div>` : ""}
            ${stale}
        </div>`;
    }).join("");
}

function _waitForScannerJob(jobId, stillRelevant = null) {
    return new Promise(resolve => {
        const poll = async () => {
            if (stillRelevant && !stillRelevant()) { resolve(null); return; }
            try {
                const job = await api(`/api/scanner/jobs/${jobId}`);
                if (!job.active || job.is_stale) { resolve(job); return; }
            } catch (error) {
                resolve({ status: "failed", display_status: "failed", message: error.message });
                return;
            }
            setTimeout(poll, 2500);
        };
        poll();
    });
}

function actionStatusBadge(status) {
    const colors = {
        open: "badge-red",
        acknowledged: "badge-blue",
        investigating: "badge-yellow",
        expected: "badge-muted",
        resolved: "badge-green",
    };
    return `<span class="badge ${colors[status] || "badge-muted"}">${status}</span>`;
}

function actionTypeBadge(type, neutral = false) {
    const labels = {
        stale_source: "Stale Source",
        outdated_source: "Outdated Source",
        error_source: "Source Error",
        empty_source: "Empty Source",
        broken_ref: "Broken Ref",
        changed_query: "Query Changed",
        refresh_failed: "Refresh Failed",
        refresh_overdue: "Refresh Overdue",
        task_failed: "Task Failed",
        script_failed: "Script Failed",
        schedule_mismatch: "Upstream Newer",
        data_quality: "Data Quality",
        dependency_stale: "Upstream Newer",
        schedule_discrepancy: "Schedule Mismatch",
        flow_failed: "Flow Failed",
        pipeline_failed: "Pipeline Failed",
        pbi_reconnect: "Power BI Reconnect",
        best_practice: "Model Quality",
        documentation_missing: "Documentation",
    };
    const colors = {
        stale_source: "badge-red",
        outdated_source: "badge-red",
        error_source: "badge-red",
        empty_source: "badge-red",
        broken_ref: "badge-red",
        changed_query: "badge-blue",
        refresh_failed: "badge-red",
        refresh_overdue: "badge-yellow",
        task_failed: "badge-red",
        script_failed: "badge-red",
        schedule_mismatch: "badge-yellow",
        data_quality: "badge-red",
        dependency_stale: "badge-yellow",
        schedule_discrepancy: "badge-yellow",
        flow_failed: "badge-red",
        pipeline_failed: "badge-red",
        pbi_reconnect: "badge-red",
        best_practice: "badge-yellow",
        documentation_missing: "badge-yellow",
    };
    const badgeClass = neutral ? "badge-muted alerts-issue-label" : (colors[type] || "badge-muted");
    return `<span class="badge ${badgeClass}">${labels[type] || type}</span>`;
}

function actionTypeLabel(type) {
    const labels = {
        stale_source: "Stale source",
        outdated_source: "Outdated source",
        error_source: "Source error",
        empty_source: "Empty source",
        broken_ref: "Broken reference",
        changed_query: "Query changed",
        refresh_failed: "Refresh failed",
        refresh_overdue: "Refresh overdue",
        task_failed: "Scheduled task failed",
        script_failed: "Script failed",
        schedule_mismatch: "Upstream data is newer",
        data_quality: "Data-quality check failed",
        dependency_stale: "Upstream data is newer",
        schedule_discrepancy: "Refresh schedule mismatch",
        flow_failed: "Flow failed",
        pipeline_failed: "Pipeline failed",
        pbi_reconnect: "Power BI sign-in needs reconnection",
        best_practice: "Model quality issue",
        documentation_missing: "Documentation incomplete",
    };
    return labels[type] || String(type || "Alert").replace(/_/g, " ");
}

function _queryHistoryEndpointForAction(action) {
    if (action.report_id || (action.asset_type === "report" && action.asset_id)) {
        return `/api/query-history/report/${action.report_id || action.asset_id}`;
    }
    if (action.source_id || (action.asset_type === "source" && action.asset_id)) {
        return `/api/query-history/materialized-view/${action.source_id || action.asset_id}`;
    }
    return "";
}

function _queryVersionLabel(version) {
    const prefix = version.is_baseline ? "Baseline" : "Change";
    return `${prefix} · ${version.detected_at ? formatDate(version.detected_at) : `version ${version.id}`}`;
}

function _queryHistoryListHtml(groups, endpoint, prefix) {
    if (!groups || groups.length === 0) {
        return '<div class="query-history-empty">No query versions captured yet. The next scan will establish a baseline.</div>';
    }
    return groups.map((group, groupIndex) => {
        const versions = group.versions || [];
        const changes = versions.filter(version => !version.is_baseline).length;
        const rows = versions.map(version => `
            <div class="query-history-version">
                <div>
                    <strong>${esc(version.is_baseline ? "Baseline" : "Changed")}</strong>
                    <span>${esc(version.detected_at ? formatDate(version.detected_at) : "Unknown time")}</span>
                </div>
                ${version.previous_version_id ? `<button type="button" class="btn-outline query-diff-open"
                    data-query-version="${version.id}"
                    data-query-previous="${version.previous_version_id}"
                    data-query-history-endpoint="${esc(endpoint)}">View diff</button>` : ""}
            </div>
        `).join("");
        return `
            <div class="query-history-group" id="${esc(prefix)}-${groupIndex}">
                <div class="query-history-group-title">
                    <span><strong>${esc(group.artifact_name)}</strong> <span class="badge badge-muted">${esc(String(group.language || "query").toUpperCase())}</span></span>
                    <span>${changes} change${changes === 1 ? "" : "s"}</span>
                </div>
                <div class="query-history-versions">${rows}</div>
            </div>
        `;
    }).join("");
}

async function _openQueryDiffModal(versionId, previousVersionId, historyEndpoint) {
    let groups;
    try {
        groups = await api(historyEndpoint);
    } catch (error) {
        toast("Query history could not be loaded: " + error.message);
        return;
    }
    const group = (groups || []).find(item => (item.versions || []).some(version => Number(version.id) === Number(versionId)));
    if (!group) {
        toast("This query version is no longer available.");
        return;
    }
    const versions = group.versions || [];
    const overlay = document.createElement("div");
    overlay.className = "task-modal-overlay query-diff-overlay";
    overlay.id = "query-diff-overlay";
    const options = versions.map(version => `<option value="${version.id}">${esc(_queryVersionLabel(version))}</option>`).join("");
    overlay.innerHTML = `
        <div class="task-modal query-diff-modal" role="dialog" aria-modal="true" aria-labelledby="query-diff-title">
            <div class="query-diff-header">
                <div>
                    <h2 id="query-diff-title">${esc(group.artifact_name)} query diff</h2>
                    <span>${esc(String(group.language || "query").toUpperCase())} · saved Metronome history</span>
                </div>
                <button type="button" class="btn-outline query-diff-close" aria-label="Close query diff">&times; Close</button>
            </div>
            <div class="query-diff-selectors">
                <label>Before<select id="query-diff-before">${options}</select></label>
                <label>After<select id="query-diff-after">${options}</select></label>
            </div>
            <div id="query-diff-content" class="query-diff-content"><div class="query-history-empty">Loading comparison...</div></div>
        </div>
    `;
    document.body.appendChild(overlay);
    const beforeSelect = overlay.querySelector("#query-diff-before");
    const afterSelect = overlay.querySelector("#query-diff-after");
    beforeSelect.value = String(previousVersionId || versions[versions.length - 1]?.id || versionId);
    afterSelect.value = String(versionId);

    const close = () => {
        document.removeEventListener("keydown", onKeyDown);
        overlay.remove();
    };
    const onKeyDown = event => { if (event.key === "Escape") close(); };
    document.addEventListener("keydown", onKeyDown);
    overlay.querySelector(".query-diff-close").addEventListener("click", close);
    overlay.addEventListener("click", event => { if (event.target === overlay) close(); });

    const renderComparison = async () => {
        const content = overlay.querySelector("#query-diff-content");
        beforeSelect.disabled = true;
        afterSelect.disabled = true;
        content.innerHTML = '<div class="query-history-empty">Loading comparison...</div>';
        try {
            const diff = await api(`/api/query-history/compare?from_version_id=${encodeURIComponent(beforeSelect.value)}&to_version_id=${encodeURIComponent(afterSelect.value)}`);
            const rows = (diff.rows || []).map(row => `
                <tr class="query-diff-${esc(row.kind)}">
                    <td class="query-diff-line">${row.before_line ?? ""}</td>
                    <td><pre>${esc(row.before_text ?? "")}</pre></td>
                    <td class="query-diff-line">${row.after_line ?? ""}</td>
                    <td><pre>${esc(row.after_text ?? "")}</pre></td>
                </tr>
            `).join("");
            content.innerHTML = `
                <div class="query-diff-times">
                    <span>Before: ${esc(diff.before.detected_at ? formatDate(diff.before.detected_at) : "Unknown")}</span>
                    <span>After: ${esc(diff.after.detected_at ? formatDate(diff.after.detected_at) : "Unknown")}</span>
                </div>
                <div class="query-diff-table-wrap"><table class="query-diff-table">
                    <thead><tr><th colspan="2">Before</th><th colspan="2">After</th></tr></thead>
                    <tbody>${rows}</tbody>
                </table></div>
            `;
        } catch (error) {
            content.innerHTML = `<div class="query-history-empty query-diff-error">Comparison failed: ${esc(error.message)}</div>`;
        } finally {
            beforeSelect.disabled = false;
            afterSelect.disabled = false;
        }
    };
    beforeSelect.addEventListener("change", renderComparison);
    afterSelect.addEventListener("change", renderComparison);
    await renderComparison();
}

function bindQueryDiffButtons(scope = document) {
    scope.querySelectorAll(".query-diff-open").forEach(button => {
        if (button.dataset.queryDiffBound === "1") return;
        button.dataset.queryDiffBound = "1";
        button.addEventListener("click", event => {
            event.stopPropagation();
            _openQueryDiffModal(
                Number(button.dataset.queryVersion),
                Number(button.dataset.queryPrevious),
                button.dataset.queryHistoryEndpoint,
            );
        });
    });
}

function alertAssetKind(action) {
    if (action.type === "pbi_reconnect") return "powerbi";
    const assetType = String(action.asset_type || "").toLowerCase();
    if (assetType === "report") return "powerbi";
    if (["flow", "script", "scheduled_task"].includes(assetType)) return "flow";
    if (assetType === "system") return "system";

    const sourceType = String(action.source_type || "").toLowerCase();
    const sourceName = String(action.asset_name || action.source_name || "").toLowerCase();
    if (["excel", "csv", "file", "folder"].some(type => sourceType.includes(type)) ||
        /\.(xlsx?|xlsm|csv)(?:$|[?#])/.test(sourceName)) {
        return "excel";
    }
    return "sql";
}

function alertAssetDisplayName(action) {
    if (action?.type === "pbi_reconnect") return "Power BI connection";
    if (String(action?.asset_type || "").toLowerCase() === "system") return "Metronome system";
    const raw = action?.asset_name || action?.source_name || action?.report_name || "Unknown asset";
    return shortNameFromPath(raw) || raw;
}

function alertAssetLogo(action) {
    const kind = alertAssetKind(action);
    const labels = {
        powerbi: "Power BI report",
        excel: "Excel source",
        sql: "SQL source",
        flow: "Flow automation",
        system: "Metronome system",
    };
    const icons = {
        powerbi: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="11" width="3" height="8" rx="1"/><rect x="9" y="7" width="3" height="12" rx="1"/><rect x="14" y="4" width="3" height="15" rx="1"/><rect x="19" y="9" width="2" height="10" rx="1"/></svg>`,
        excel: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h13a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z"/><path d="m7.5 8 5 8m0-8-5 8M14 8h3m-3 4h3m-3 4h3"/></svg>`,
        sql: `<svg viewBox="0 0 24 24" aria-hidden="true"><ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6"/></svg>`,
        flow: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="8" r="2.5"/><circle cx="10" cy="18" r="2.5"/><path d="M8.4 6.4 15.5 7.6M16.5 10l-5.2 5.8M8.5 15.8 6.7 8.4"/></svg>`,
        system: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 3v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2.1 2.1m8.6 8.6 2.1 2.1m0-12.8-2.1 2.1m-8.6 8.6-2.1 2.1"/></svg>`,
    };
    if (action.type === "pbi_reconnect") labels.powerbi = "Power BI connection";
    return `<span class="alert-source-logo alert-source-logo-${kind}" role="img" aria-label="${labels[kind]}" title="${labels[kind]}">${icons[kind]}</span>`;
}

function _notifySlaIssueReasons(type) {
    if (type === "refresh_failed" || type === "refresh_overdue" || type === "schedule_mismatch") {
        return [
            "The issue appears to be caused by an outdated data source.",
            "The issue may be related to internet or gateway connectivity.",
            "The issue may be related to scraping or automation.",
            "The root cause is still under investigation.",
        ];
    }
    if (type === "stale_source" || type === "outdated_source" || type === "error_source" || type === "empty_source") {
        return [
            "The source data has not arrived or has not refreshed as expected.",
            "The upstream system appears to be delayed.",
            "The issue may be related to scraping or automation.",
            "The root cause is still under investigation.",
        ];
    }
    if (["task_failed", "script_failed", "flow_failed", "pipeline_failed"].includes(type)) {
        return [
            "The scheduled automation failed and needs a rerun after investigation.",
            "The issue may be related to credentials, access, or a script dependency.",
            "The issue may be related to internet or gateway connectivity.",
            "The root cause is still under investigation.",
        ];
    }
    if (type === "pbi_reconnect") {
        return [
            "The saved Power BI sign-in needs to be reconnected.",
            "Microsoft access or conditional-access policy may have changed.",
            "The root cause is still under investigation.",
        ];
    }
    if (type === "broken_ref" || type === "changed_query") {
        return [
            "The source reference or query changed and needs confirmation.",
            "The downstream report needs a source mapping review.",
            "The root cause is still under investigation.",
        ];
    }
    return ["The root cause is still under investigation."];
}

function _notifySlaDefaultSla(type) {
    if (["refresh_failed", "error_source", "empty_source", "task_failed", "script_failed", "flow_failed", "pipeline_failed", "pbi_reconnect"].includes(type)) {
        return { value: 4, unit: "hours" };
    }
    if (["refresh_overdue", "schedule_mismatch", "stale_source", "outdated_source"].includes(type)) {
        return { value: 1, unit: "days" };
    }
    return { value: 2, unit: "days" };
}

function _notifySlaPersonByName(name) {
    const target = String(name || "").trim().toLowerCase();
    if (!target) return null;
    return (window._dashboardPeople || []).find(p => String(p.name || "").trim().toLowerCase() === target) || null;
}

function _notifySlaReportForAction(action) {
    const reports = window._dashboardReports || [];
    const reportId = action.report_id || (action.asset_type === "report" ? action.asset_id : null) || action.top_report_id;
    if (reportId) {
        const found = reports.find(r => Number(r.id) === Number(reportId));
        if (found) return found;
    }
    const name = action.report_name || (action.asset_type === "report" ? action.asset_name : null) || action.top_report_name;
    if (!name) return null;
    return reports.find(r => r.name === name) || null;
}

function _notifySlaSourceForAction(action) {
    const sources = window._dashboardSources || [];
    const sourceId = action.source_id || (action.asset_type === "source" ? action.asset_id : null);
    if (sourceId) {
        const found = sources.find(s => Number(s.id) === Number(sourceId));
        if (found) return found;
    }
    const name = action.source_name || (action.asset_type === "source" ? action.asset_name : null);
    if (!name) return null;
    return sources.find(s => s.name === name) || null;
}

function _notifySlaRecipientSuggestions(action) {
    const selected = new Map();
    const add = (name, reason) => {
        const person = _notifySlaPersonByName(name);
        if (!person || !person.email) return;
        const key = person.email.toLowerCase();
        if (!selected.has(key)) selected.set(key, { person, reason });
    };

    add(action.assigned_to, "Assigned owner");
    const source = _notifySlaSourceForAction(action);
    const report = _notifySlaReportForAction(action);
    if (source) add(source.owner, "Source owner");
    if (report) {
        add(report.owner, "Report owner");
        add(report.business_owner, "Business owner");
    }
    return selected;
}

function _notifySlaEmailTokens(value) {
    return String(value || "")
        .split(/[\s,;]+/)
        .map(v => v.trim())
        .filter(Boolean);
}

function _notifySlaValidEmail(value) {
    return /^[^\s@]+@[^\s@]+$/.test(String(value || "").trim());
}

function _notifySlaCollectRecipients() {
    const picked = [];
    document.querySelectorAll(".notify-sla-recipient-check:checked").forEach(input => {
        if (input.dataset.email) picked.push(input.dataset.email);
    });
    const customInput = document.getElementById("notify-sla-custom-emails");
    const tokens = _notifySlaEmailTokens(customInput ? customInput.value : "");
    const invalid = tokens.filter(email => !_notifySlaValidEmail(email));
    if (invalid.length) {
        toast(`Check custom email: ${invalid[0]}`);
        return null;
    }
    const seen = new Set();
    return [...picked, ...tokens].filter(email => {
        const key = email.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

function _notifySlaAssetName(action) {
    return alertAssetDisplayName(action);
}

function _notifySlaBuildBody(action, reason, slaValue, slaUnit) {
    const assetName = _notifySlaAssetName(action);
    const issue = actionTypeLabel(action.type);
    const report = _notifySlaReportForAction(action);
    const source = _notifySlaSourceForAction(action);
    const slaText = `${slaValue} ${slaUnit}`;
    const lines = [
        "Hi,",
        "",
        "This is an SLA notification for an active alert.",
        "",
        `Asset: ${assetName}`,
        `Issue: ${issue}`,
        `Status: ${action.status || "open"}`,
        `Assigned owner: ${action.assigned_to || "Unassigned"}`,
        `Views last 30 days: ${fmtInt(action.impact_views_30d || 0)}`,
        `Degraded since: ${formatDateOnly(action.degraded_since || action.created_at)}`,
        "",
        `Reason: ${reason}`,
        `Estimated SLA: ${slaText}`,
    ];

    if (action.recommendation) {
        lines.push("", `Recommended next step: ${action.recommendation}`);
    }
    if (source && source.owner) {
        lines.push(`Source owner: ${source.owner}`);
    }
    if (report) {
        if (report.owner) lines.push(`Report owner: ${report.owner}`);
        if (report.business_owner) lines.push(`Business owner: ${report.business_owner}`);
    }
    if (action.detail_items && action.detail_items.length) {
        const details = action.detail_items.slice(0, 4).map(item => {
            const gap = item.delta_hours < 48 ? `${item.delta_hours} hours` : `${Math.floor(item.delta_hours / 24)} days`;
            return `- ${item.name}: ${gap} newer than the report`;
        });
        lines.push("", "Context:", ...details);
    }

    lines.push("", "Thanks,", "Metronome");
    return lines.join("\n");
}

function _notifySlaModalHtml(action) {
    const people = window._dashboardPeople || [];
    const profiles = people.filter(p => p.email && (p.role === "BI" || p.role === "Business"));
    const suggestions = _notifySlaRecipientSuggestions(action);
    const suggestedEmails = new Set([...suggestions.keys()]);
    const reasonOptions = _notifySlaIssueReasons(action.type);
    const defaultSla = _notifySlaDefaultSla(action.type);
    const assetName = _notifySlaAssetName(action);
    const issue = actionTypeLabel(action.type);
    const groupHtml = ["BI", "Business"].map(role => {
        const rolePeople = profiles.filter(p => p.role === role);
        const rows = rolePeople.length ? rolePeople.map(p => {
            const emailKey = p.email.toLowerCase();
            const suggestion = suggestions.get(emailKey);
            return `
                <label class="notify-sla-choice">
                    <input type="checkbox" class="notify-sla-recipient-check" data-email="${esc(p.email)}" ${suggestedEmails.has(emailKey) ? "checked" : ""}>
                    <span>
                        <strong>${esc(p.name)}</strong>
                        <small>${esc(p.email)}${suggestion ? ` - ${esc(suggestion.reason)}` : ""}</small>
                    </span>
                </label>
            `;
        }).join("") : '<div class="notify-sla-empty">No mapped emails</div>';
        return `
            <div class="notify-sla-recipient-group">
                <div class="notify-sla-group-title">${role}</div>
                ${rows}
            </div>
        `;
    }).join("");

    return `
        <div class="task-modal-overlay" id="notify-sla-overlay">
            <div class="task-modal notify-sla-modal" role="dialog" aria-modal="true" aria-labelledby="notify-sla-title">
                <h2 id="notify-sla-title">Notify SLA</h2>
                <div class="notify-sla-summary">
                    <strong>${esc(assetName)}</strong>
                    <span>${esc(issue)} - ${esc(action.status || "open")} - ${fmtInt(action.impact_views_30d || 0)} impact views</span>
                </div>

                <label>Recipients</label>
                <div class="notify-sla-recipient-grid">${groupHtml}</div>

                <label for="notify-sla-custom-emails">Custom emails</label>
                <input id="notify-sla-custom-emails" type="text" placeholder="name@example.com; team@example.com">

                <label for="notify-sla-reason-preset">Reason</label>
                <select id="notify-sla-reason-preset">
                    ${reasonOptions.map((reason, index) => `<option value="${esc(reason)}"${index === 0 ? " selected" : ""}>${esc(reason)}</option>`).join("")}
                    <option value="__custom__">Custom reason</option>
                </select>
                <textarea id="notify-sla-reason" rows="4">${esc(reasonOptions[0])}</textarea>

                <label>Estimated SLA</label>
                <div class="notify-sla-estimate">
                    <input id="notify-sla-value" type="number" min="1" step="1" value="${defaultSla.value}">
                    <select id="notify-sla-unit">
                        <option value="hours"${defaultSla.unit === "hours" ? " selected" : ""}>hours</option>
                        <option value="days"${defaultSla.unit === "days" ? " selected" : ""}>days</option>
                    </select>
                </div>

                <div class="task-modal-actions notify-sla-actions">
                    <button type="button" id="notify-sla-cancel">Cancel</button>
                    <button type="button" id="notify-sla-copy">Copy Email</button>
                    <button type="button" class="btn-primary" id="notify-sla-open">Open Draft</button>
                </div>
            </div>
        </div>
    `;
}

function _notifySlaReadEmail(action) {
    const recipients = _notifySlaCollectRecipients();
    if (!recipients) return null;
    if (recipients.length === 0) {
        toast("Choose at least one recipient or add a custom email");
        return null;
    }
    const reason = (document.getElementById("notify-sla-reason")?.value || "").trim();
    if (!reason) {
        toast("Add a reason before opening the draft");
        return null;
    }
    const slaValue = parseInt(document.getElementById("notify-sla-value")?.value || "", 10);
    if (!Number.isFinite(slaValue) || slaValue < 1) {
        toast("Enter an SLA of at least 1");
        return null;
    }
    const slaUnit = document.getElementById("notify-sla-unit")?.value || "hours";
    const subject = `SLA notice: ${actionTypeLabel(action.type)} - ${_notifySlaAssetName(action)}`;
    const body = _notifySlaBuildBody(action, reason, slaValue, slaUnit);
    return { recipients, subject, body };
}

function _notifySlaOpenDraft(action) {
    const email = _notifySlaReadEmail(action);
    if (!email) return;
    const to = email.recipients.map(recipient => encodeURIComponent(recipient)).join(",");
    window.location.href = `mailto:${to}?subject=${encodeURIComponent(email.subject)}&body=${encodeURIComponent(email.body)}`;
}

async function _notifySlaCopyEmail(action) {
    const email = _notifySlaReadEmail(action);
    if (!email) return;
    try {
        await navigator.clipboard.writeText(`To: ${email.recipients.join("; ")}\nSubject: ${email.subject}\n\n${email.body}`);
        toast("Email copied");
    } catch (_) {
        toast("Clipboard unavailable");
    }
}

function _openNotifySlaModal(actionId) {
    const action = (window._dashboardActions || []).find(a => String(a.id) === String(actionId));
    if (!action) {
        toast("Alert not found");
        return;
    }
    document.getElementById("notify-sla-overlay")?.remove();
    document.body.insertAdjacentHTML("beforeend", _notifySlaModalHtml(action));
    const overlay = document.getElementById("notify-sla-overlay");
    const close = () => overlay?.remove();
    overlay?.addEventListener("click", e => {
        if (e.target === overlay) close();
    });
    document.getElementById("notify-sla-cancel")?.addEventListener("click", close);
    document.getElementById("notify-sla-open")?.addEventListener("click", () => _notifySlaOpenDraft(action));
    document.getElementById("notify-sla-copy")?.addEventListener("click", () => _notifySlaCopyEmail(action));
    const preset = document.getElementById("notify-sla-reason-preset");
    const reason = document.getElementById("notify-sla-reason");
    preset?.addEventListener("change", () => {
        if (!reason || preset.value === "__custom__") return;
        reason.value = preset.value;
    });
    reason?.focus();
}

function typeBadge(type) {
    const colors = {
        csv: "badge-blue", excel: "badge-green", sql: "badge-yellow",
        postgresql: "badge-yellow", mysql: "badge-yellow", oracle: "badge-yellow",
        odbc: "badge-yellow", oledb: "badge-yellow", ssas: "badge-yellow",
        redshift: "badge-yellow", snowflake: "badge-yellow", bigquery: "badge-yellow",
        sharepoint: "badge-blue", web: "badge-blue", folder: "badge-blue",
    };
    return `<span class="badge badge-type ${colors[type] || "badge-muted"}">${type}</span>`;
}

function daysOld(dateStr) {
    if (!dateStr) return null;
    const d = parseAppTimestamp(dateStr);
    if (isNaN(d.getTime())) return null;
    return Math.floor((Date.now() - d.getTime()) / 86400000);
}

function timeAgo(dateStr) {
    if (!dateStr) return "-";
    const d = parseAppTimestamp(dateStr);
    if (isNaN(d.getTime())) {
        return "-";
    }
    if (d.getFullYear() < 2000) return "-";
    const now = new Date();
    const diffMs = now - d;
    const mins = Math.floor(diffMs / 60000);
    if (mins < 0) return "in the future";
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    if (days < 30) return `${days}d ago`;
    const months = Math.floor(days / 30);
    if (months < 12) return `${months}mo ago`;
    return `${Math.floor(months / 12)}y ago`;
}

const FRESHNESS_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function sourceFreshnessRuleType(source) {
    if (source.freshness_rule_type) return source.freshness_rule_type;
    if (source.custom_fresh_days != null && source.custom_fresh_days > 0) return "custom";
    return "";
}

function sourceHasFreshnessRule(source) {
    if (source.freshness_mode === "disabled") return false;
    if (source.freshness_mode === "inherit") return source.freshness?.status === "mapped" && !!sourceFreshnessRuleType(source);
    return !!sourceFreshnessRuleType(source);
}

function sourceFreshnessDays(source) {
    if (!source.freshness_schedule_days) return [];
    return source.freshness_schedule_days.split(",").map(d => d.trim()).filter(Boolean);
}

function freshnessRuleLabel(source) {
    const meta = source.freshness || {};
    if (source.freshness_mode === "disabled") return "Disabled";
    if (source.freshness_mode === "inherit" && meta.status !== "mapped") {
        return ({ conflict: "Inheritance conflict", suspended: "Inherited · paused", unmapped: "Unmapped" })[meta.status] || "Awaiting inheritance";
    }
    const type = sourceFreshnessRuleType(source);
    const time = source.freshness_schedule_time ? ` at ${source.freshness_schedule_time}` : "";
    const prefix = source.freshness_mode === "inherit" ? "Inherited · " : "";
    if (type === "daily") return `${prefix}Daily${time}`;
    if (type === "fixed") {
        const days = sourceFreshnessDays(source).map(d => d.slice(0, 3)).join(", ");
        return `${prefix}${days ? `Fixed: ${days}` : "Fixed"}${time}`;
    }
    if (type === "monthly") return `${prefix}Monthly: day ${source.freshness_schedule_day}${time}`;
    if (type === "custom" && source.custom_fresh_days) return `${prefix}Custom: ${source.custom_fresh_days}d`;
    return "-";
}

function _freshnessRuleFormHtml(source, opts = {}) {
    const prefix = opts.prefix || "freshness";
    const freshnessType = sourceFreshnessRuleType(source);
    const selectedMode = source.freshness_mode === "inherit"
        ? "inherit" : source.freshness_mode === "disabled" ? "disabled" : (freshnessType || "manual_invalid");
    const hasFreshnessRule = sourceHasFreshnessRule(source);
    const freshVal = source.custom_fresh_days != null && source.custom_fresh_days > 0 ? source.custom_fresh_days : "";
    const selectedFreshDays = new Set(sourceFreshnessDays(source));
    const dayBoxes = FRESHNESS_DAYS.map(day => `
        <label class="freshness-day-pill">
            <input type="checkbox" value="${day}" ${selectedFreshDays.has(day) ? "checked" : ""}>
            <span>${day.slice(0, 3)}</span>
        </label>
    `).join("");
    const wideClass = opts.wide === false ? "" : " freshness-rule-form-wide";

    return `
        <div class="freshness-rule-form${wideClass}" data-freshness-prefix="${esc(prefix)}">
            <label class="freshness-label">Rule
                <select id="${esc(prefix)}-rule-type" class="freshness-select">
                    <option value="inherit" ${selectedMode === "inherit" ? "selected" : ""}>Inherit producer schedule</option>
                    <option value="disabled" ${selectedMode === "disabled" ? "selected" : ""}>No rule (disabled)</option>
                    ${selectedMode === "manual_invalid" ? '<option value="manual_invalid" selected disabled>Manual rule needs repair</option>' : ""}
                    <option value="daily" ${selectedMode === "daily" ? "selected" : ""}>Manual · daily</option>
                    <option value="custom" ${selectedMode === "custom" ? "selected" : ""}>Manual · custom days</option>
                    <option value="fixed" ${selectedMode === "fixed" ? "selected" : ""}>Manual · fixed schedule</option>
                    <option value="monthly" ${selectedMode === "monthly" ? "selected" : ""}>Manual · monthly</option>
                </select>
            </label>
            <label class="freshness-label freshness-custom-options">Healthy up to
                <input type="number" id="${esc(prefix)}-fresh-days-input" value="${freshVal}" placeholder="days" min="1" max="9999" class="input-sm">
                days
            </label>
            <div class="freshness-fixed-options">
                <span class="freshness-label">Refresh days</span>
                <div class="freshness-day-list">${dayBoxes}</div>
                <span class="freshness-help">Choose the expected refresh days</span>
            </div>
            <label class="freshness-label freshness-monthly-options">Day of month
                <input type="number" id="${esc(prefix)}-month-day" value="${source.freshness_schedule_day || 1}" min="1" max="31" class="input-sm">
            </label>
            <label class="freshness-label freshness-timed-options">Expected time
                <input type="time" id="${esc(prefix)}-refresh-time" value="${esc(source.freshness_schedule_time || "")}">
            </label>
            <button class="btn-sm btn-blue" id="${esc(prefix)}-save-freshness">Save</button>
            ${hasFreshnessRule ? `<button class="btn-sm btn-outline" id="${esc(prefix)}-reset-freshness">Clear rule</button>` : ""}
            ${hasFreshnessRule
                ? `<span class="badge badge-blue" style="font-size:0.72rem">${esc(freshnessRuleLabel(source))}</span>`
                : `<span style="color:var(--text-dim);font-size:0.75rem">${esc(freshnessRuleLabel(source))}</span>`}
            ${(source.freshness?.warnings || []).length ? `<span style="color:var(--yellow);font-size:0.75rem">Schedule warning</span>` : ""}
            ${(source.freshness?.conflicts || []).length ? `<span style="color:var(--red);font-size:0.75rem">Resolve schedule conflict</span>` : ""}
        </div>
    `;
}

function _bindFreshnessRuleForm(panel, source, opts = {}) {
    const prefix = opts.prefix || "freshness";
    const ruleTypeSelect = panel.querySelector(`#${prefix}-rule-type`);
    const afterChange = typeof opts.afterChange === "function" ? opts.afterChange : null;
    const syncFreshnessOptions = () => {
        const type = ruleTypeSelect ? ruleTypeSelect.value : "";
        panel.querySelectorAll(".freshness-custom-options").forEach(el => {
            el.style.display = type === "custom" ? "flex" : "none";
        });
        panel.querySelectorAll(".freshness-fixed-options").forEach(el => {
            el.style.display = type === "fixed" ? "flex" : "none";
        });
        panel.querySelectorAll(".freshness-monthly-options").forEach(el => {
            el.style.display = type === "monthly" ? "flex" : "none";
        });
        panel.querySelectorAll(".freshness-timed-options").forEach(el => {
            el.style.display = ["daily", "fixed", "monthly"].includes(type) ? "flex" : "none";
        });
    };
    if (ruleTypeSelect) {
        ruleTypeSelect.addEventListener("change", syncFreshnessOptions);
        syncFreshnessOptions();
    }
    const saveFreshBtn = panel.querySelector(`#${prefix}-save-freshness`);
    if (saveFreshBtn) {
        saveFreshBtn.addEventListener("click", async () => {
            const ruleType = ruleTypeSelect ? ruleTypeSelect.value : "";
            if (ruleType === "disabled") {
                try {
                    await apiDelete(`/api/sources/${source.id}/freshness-rule`);
                    toast("Freshness monitoring disabled");
                    if (afterChange) await afterChange();
                } catch (err) {
                    toast("Failed: " + err.message);
                }
                return;
            }
            if (ruleType === "inherit") {
                try {
                    await apiPut(`/api/sources/${source.id}/freshness-rule`, { mode: "inherit" });
                    toast("Freshness now inherits its producer schedule");
                    if (afterChange) await afterChange();
                } catch (err) {
                    toast("Failed: " + err.message);
                }
                return;
            }
            const payload = { mode: "manual", rule_type: ruleType };
            if (ruleType === "custom") {
                const raw = panel.querySelector(`#${prefix}-fresh-days-input`).value.trim();
                const fd = parseInt(raw, 10);
                if (isNaN(fd) || fd < 1) {
                    toast("Enter at least 1 freshness day");
                    return;
                }
                payload.fresh_days = fd;
            }
            if (ruleType === "fixed") {
                const days = [...panel.querySelectorAll(".freshness-day-pill input:checked")].map(el => el.value);
                if (days.length === 0) {
                    toast("Choose at least one refresh day");
                    return;
                }
                payload.refresh_days = days;
            }
            if (ruleType === "monthly") {
                const monthDay = parseInt(panel.querySelector(`#${prefix}-month-day`).value, 10);
                if (isNaN(monthDay) || monthDay < 1 || monthDay > 31) {
                    toast("Choose a day from 1 to 31");
                    return;
                }
                payload.month_day = monthDay;
            }
            if (["daily", "fixed", "monthly"].includes(ruleType)) {
                payload.refresh_time = panel.querySelector(`#${prefix}-refresh-time`)?.value || null;
            }
            try {
                await apiPut(`/api/sources/${source.id}/freshness-rule`, payload);
                toast("Freshness rule saved - re-probe to apply");
                if (afterChange) await afterChange();
            } catch (err) {
                toast("Failed: " + err.message);
            }
        });
    }

    const resetFreshBtn = panel.querySelector(`#${prefix}-reset-freshness`);
    if (resetFreshBtn) {
        resetFreshBtn.addEventListener("click", async () => {
            try {
                await apiDelete(`/api/sources/${source.id}/freshness-rule`);
                toast("Freshness rule cleared - source not monitored");
                if (afterChange) {
                    await afterChange();
                    return;
                }
                if (ruleTypeSelect) ruleTypeSelect.value = "";
                const freshInput = panel.querySelector(`#${prefix}-fresh-days-input`);
                if (freshInput) freshInput.value = "";
                panel.querySelectorAll(".freshness-day-pill input").forEach(box => { box.checked = false; });
                syncFreshnessOptions();
            } catch (err) {
                toast("Failed: " + err.message);
            }
        });
    }
}

function parseAppTimestamp(value) {
    if (!value) return new Date(NaN);
    const raw = String(value).trim();
    // Database monitoring timestamps without an offset are UTC.
    return new Date(/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(raw) ? raw.replace(' ', 'T') + 'Z' : raw);
}

function formatDate(dateStr) {
    if (!dateStr) return "-";
    const d = parseAppTimestamp(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString('en-GB', { timeZone: 'Asia/Dubai', day: '2-digit', month: 'short', year: 'numeric' })
         + ' ' + d.toLocaleTimeString('en-GB', { timeZone: 'Asia/Dubai', hour: '2-digit', minute: '2-digit' });
}

function formatDateOnly(dateStr) {
    if (!dateStr) return "-";
    const d = parseAppTimestamp(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString("en-GB", { timeZone: "Asia/Dubai", day: "2-digit", month: "short", year: "numeric" });
}

function formatCompactTimestamp(dateStr) {
    if (!dateStr) return '-';
    const d = parseAppTimestamp(dateStr);
    if (isNaN(d.getTime())) return String(dateStr);
    const parts = new Intl.DateTimeFormat('en-GB', {timeZone:'Asia/Dubai', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23'}).formatToParts(d);
    const value = type => parts.find(part => part.type === type).value;
    return ['year','month','day','hour','minute'].map(value).join('-');
}

function exportTableCSV(tableId, filename) {
    const dt = window._dt && window._dt[tableId];
    if (!dt) return;
    const rows = dt._displayRows || dt.rows;
    const cols = dt.columns;
    const header = cols.map(c => c.label).join(",");
    const body = rows.map(r =>
        cols.map(c => {
            let val = r[c.key] ?? "";
            val = String(val).replace(/"/g, '""');
            return `"${val}"`;
        }).join(",")
    ).join("\n");
    const csv = header + "\n" + body;
    const blob = new Blob([csv], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename || (tableId + ".csv");
    a.click();
    URL.revokeObjectURL(a.href);
}

function toast(msg) {
    const el = document.createElement("div");
    el.className = "toast";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3500);
}

function pct(n, total) {
    if (!total) return 0;
    return Math.round((n / total) * 100);
}


// ── Source name parsing ──

const DB_TYPES = new Set(["sql", "postgresql", "mysql", "oracle", "odbc", "oledb", "ssas", "redshift", "snowflake", "bigquery"]);

function parseSourceName(s) {
    const name = s.name || "";
    const type = s.type || "";

    if (DB_TYPES.has(type)) {
        const lastSlash = name.lastIndexOf("/");
        const afterSlash = lastSlash >= 0 ? name.substring(lastSlash + 1) : name;
        const strip = v => v.replace(/\s*\([^)]*\)\s*$/, "").trim();
        const dotIdx = afterSlash.indexOf(".");
        if (dotIdx >= 0) {
            return {
                shortName: strip(afterSlash.substring(dotIdx + 1)),
                folderSchema: strip(afterSlash.substring(0, dotIdx)),
                fullLocation: name
            };
        }
        return { shortName: strip(afterSlash), folderSchema: "-", fullLocation: name };
    }

    const fileName = name.includes("/") ? name.substring(name.lastIndexOf("/") + 1)
                   : name.includes("\\") ? name.substring(name.lastIndexOf("\\") + 1)
                   : name;
    const dotIdx = fileName.lastIndexOf(".");
    const shortName = dotIdx > 0 ? fileName.substring(0, dotIdx) : fileName;
    const connInfo = s.connection_info || name;
    const lastSep = Math.max(connInfo.lastIndexOf("/"), connInfo.lastIndexOf("\\"));
    const folder = lastSep >= 0 ? connInfo.substring(0, lastSep) : "-";

    return { shortName, folderSchema: folder, fullLocation: connInfo || name };
}


// ── DataTable ──

// Standard column widths by type
const COL_W = { xs: 50, sm: 75, md: 110, lg: 170, xl: 300 };

function _saveDTState(tableId) {
    const dt = window._dt[tableId];
    if (!dt) return;
    const state = { filters: dt.filters, sortCol: dt.sortCol, sortDir: dt.sortDir };
    try { sessionStorage.setItem("dt_state_" + tableId, JSON.stringify(state)); } catch (_) {}
}

function _loadDTState(tableId) {
    try {
        const raw = sessionStorage.getItem("dt_state_" + tableId);
        return raw ? JSON.parse(raw) : null;
    } catch (_) { return null; }
}

function dataTable(tableId, columns, rows, opts) {
    window._dt = window._dt || {};
    const saved = _loadDTState(tableId);
    window._dt[tableId] = {
        columns, rows,
        sortCol: saved ? saved.sortCol : null,
        sortDir: saved ? saved.sortDir : "asc",
        filters: saved ? saved.filters : {},
        opts: opts || {},
    };
    return _renderDT(tableId);
}

function _isInteractiveTableTarget(target) {
    return !!target.closest("button, a, input, select, textarea, label, [role='button']");
}

function _filterAndSortDT(dt) {
    const { columns, sortCol, sortDir, filters } = dt;
    let rows = dt.rows.filter(r => {
        for (const col of columns) {
            if (col.filterable === false) continue;
            const f = (filters[col.key] || "").toLowerCase();
            if (!f) continue;
            const rawVal = col.filterVal ? col.filterVal(r) : col.sortVal ? col.sortVal(r) : (r[col.key] ?? "");
            const val = String(rawVal).toLowerCase();
            if (f.includes("|")) {
                if (!f.split("|").some(p => val.includes(p))) return false;
            } else {
                if (!val.includes(f)) return false;
            }
        }
        return true;
    });

    if (sortCol) {
        const col = columns.find(c => c.key === sortCol);
        if (col && col.sortable !== false) {
            rows = [...rows].sort((a, b) => {
                let va = col.sortVal ? col.sortVal(a) : (a[sortCol] ?? "");
                let vb = col.sortVal ? col.sortVal(b) : (b[sortCol] ?? "");
                if (typeof va === "string") va = va.toLowerCase();
                if (typeof vb === "string") vb = vb.toLowerCase();
                if (va < vb) return sortDir === "asc" ? -1 : 1;
                if (va > vb) return sortDir === "asc" ? 1 : -1;
                return 0;
            });
        }
    }
    return rows;
}

function _colStyle(c) {
    const w = c.width || 0;
    if (!w) return "";
    return ` style="min-width:${w}px;width:${w}px"`;
}

function _renderDT(tableId) {
    const dt = window._dt[tableId];
    const { columns, sortCol, sortDir, filters } = dt;
    let rows = _filterAndSortDT(dt);

    const arrow = (key) => {
        if (sortCol !== key) return '<span class="sort-arrow">&#9650;</span>';
        return sortDir === "asc"
            ? '<span class="sort-arrow">&#9650;</span>'
            : '<span class="sort-arrow">&#9660;</span>';
    };

    const headerCells = columns.map(c => {
        const isSortable = c.sortable !== false;
        const sortCls = isSortable ? 'sortable' : '';
        const activeCls = isSortable && sortCol === c.key ? ' sort-' + sortDir : '';
        const sortArrow = isSortable ? arrow(c.key) : '';
        return `<th class="resizable ${sortCls}${activeCls}" data-dt="${tableId}" data-col="${c.key}"${_colStyle(c)}>${c.label}${sortArrow}<div class="col-resizer"></div></th>`;
    }).join("");

    const filterCells = columns.map(c => {
        if (c.filterable === false) return '<th></th>';
        const ph = c.filterPlaceholder || "Filter...";
        return `<th><input type="text" data-dt="${tableId}" data-fcol="${c.key}" placeholder="${ph}" value="${filters[c.key] || ""}"></th>`;
    }).join("");

    const clickable = dt.opts && dt.opts.onRowClick ? ' data-clickable="1"' : '';
    const bodyRows = rows.map((r, i) => {
        const archivedCls = r.archived ? ' class="row-archived"' : '';
        return `<tr data-dt="${tableId}" data-row-idx="${i}"${clickable}${archivedCls}>${columns.map(c => `<td>${c.render ? c.render(r) : (r[c.key] ?? "-")}</td>`).join("")}</tr>`;
    }).join("");

    dt._displayRows = rows;

    return `
        <div class="table-wrapper">
            <table id="${tableId}">
                <thead>
                    <tr>${headerCells}</tr>
                    <tr class="filter-row">${filterCells}</tr>
                </thead>
                <tbody>${bodyRows || '<tr><td colspan="' + columns.length + '" style="text-align:center;color:var(--text-dim);padding:2rem">No data</td></tr>'}</tbody>
            </table>
        </div>
        <div class="table-count">${rows.length} of ${dt.rows.length} rows</div>
    `;
}

function bindDataTables() {
    document.querySelectorAll("th.sortable[data-dt]").forEach(th => {
        th.addEventListener("click", (e) => {
            if (e.target.classList.contains("col-resizer")) return;
            const id = th.dataset.dt;
            const col = th.dataset.col;
            const dt = window._dt[id];
            if (dt.sortCol === col) {
                dt.sortDir = dt.sortDir === "asc" ? "desc" : "asc";
            } else {
                dt.sortCol = col;
                dt.sortDir = "asc";
            }
            _saveDTState(id);
            _refreshDT(id);
        });
    });

    document.querySelectorAll("tr.filter-row input[data-dt]").forEach(inp => {
        inp.addEventListener("input", () => {
            const id = inp.dataset.dt;
            const col = inp.dataset.fcol;
            window._dt[id].filters[col] = inp.value;
            _saveDTState(id);
            _refreshDT(id);
        });
    });

    document.querySelectorAll("tr[data-clickable]").forEach(tr => {
        tr.addEventListener("click", (e) => {
            if (_isInteractiveTableTarget(e.target)) return;
            const id = tr.dataset.dt;
            const idx = parseInt(tr.dataset.rowIdx);
            const dt = window._dt[id];
            if (dt.opts && dt.opts.onRowClick && dt._displayRows) {
                dt.opts.onRowClick(dt._displayRows[idx]);
            }
        });
    });

    document.querySelectorAll("td .cell-expandable").forEach(el => {
        el.addEventListener("dblclick", (e) => {
            e.stopPropagation();
            el.classList.toggle("expanded");
        });
    });

    // View path buttons inside data tables
    document.querySelectorAll(".view-path-btn").forEach(btn => {
        if (btn._viewBound) return;
        btn._viewBound = true;
        btn.addEventListener("click", async (e) => {
            e.stopPropagation();
            try { await apiPostJson("/api/scanner/open-path", { path: btn.dataset.path }); }
            catch { toast("Could not open path (only works on server machine)"); }
        });
    });

    _bindColumnResizers();
}

function _bindColumnResizers() {
    document.querySelectorAll(".col-resizer").forEach(resizer => {
        resizer.addEventListener("mousedown", (e) => {
            e.preventDefault();
            e.stopPropagation();
            const th = resizer.parentElement;
            const table = th.closest("table");
            const colIdx = Array.from(th.parentElement.children).indexOf(th);
            const startX = e.pageX;
            const startWidth = th.offsetWidth;

            resizer.classList.add("dragging");

            function onMouseMove(e) {
                const newWidth = Math.max(40, startWidth + (e.pageX - startX));
                th.style.width = newWidth + "px";
                th.style.minWidth = newWidth + "px";
                const filterTh = table.querySelector("tr.filter-row")?.children[colIdx];
                if (filterTh) {
                    filterTh.style.width = newWidth + "px";
                    filterTh.style.minWidth = newWidth + "px";
                }
                table.querySelectorAll("tbody tr").forEach(row => {
                    const cell = row.children[colIdx];
                    if (cell) {
                        const expandable = cell.querySelector(".cell-expandable");
                        if (expandable) expandable.style.maxWidth = (newWidth - 20) + "px";
                    }
                });
            }

            function onMouseUp() {
                resizer.classList.remove("dragging");
                document.removeEventListener("mousemove", onMouseMove);
                document.removeEventListener("mouseup", onMouseUp);
            }

            document.addEventListener("mousemove", onMouseMove);
            document.addEventListener("mouseup", onMouseUp);
        });
    });
}

function detectTableScroll() {
    document.querySelectorAll(".table-wrapper").forEach(wrapper => {
        const hasScroll = wrapper.scrollWidth > wrapper.clientWidth;
        wrapper.classList.toggle("has-scroll", hasScroll);
        wrapper.addEventListener("scroll", () => {
            const atEnd = wrapper.scrollLeft + wrapper.clientWidth >= wrapper.scrollWidth - 2;
            wrapper.classList.toggle("has-scroll", !atEnd && wrapper.scrollWidth > wrapper.clientWidth);
        });
    });
}

function _refreshDT(tableId) {
    const dt = window._dt[tableId];
    const table = document.getElementById(tableId);
    if (!table) return;

    const { columns, sortCol, sortDir } = dt;
    let rows = _filterAndSortDT(dt);
    dt._displayRows = rows;

    const clickable = dt.opts && dt.opts.onRowClick ? ' data-clickable="1"' : '';
    const bodyHTML = rows.map((r, i) =>
        `<tr data-dt="${tableId}" data-row-idx="${i}"${clickable}>${columns.map(c => `<td>${c.render ? c.render(r) : (r[c.key] ?? "-")}</td>`).join("")}</tr>`
    ).join("") || `<tr><td colspan="${columns.length}" style="text-align:center;color:var(--text-dim);padding:2rem">No data</td></tr>`;

    const tbody = table.querySelector("tbody");
    if (tbody) tbody.innerHTML = bodyHTML;

    // Update sort arrows in header
    table.querySelectorAll("thead tr:first-child th[data-dt]").forEach(th => {
        const col = th.dataset.col;
        const cDef = columns.find(c => c.key === col);
        const isSortable = cDef && cDef.sortable !== false;
        th.className = `resizable${isSortable ? ' sortable' : ''}${isSortable && sortCol === col ? ' sort-' + sortDir : ''}`;
        const arrow = th.querySelector(".sort-arrow");
        if (arrow) arrow.innerHTML = sortCol === col && sortDir === "desc" ? "&#9660;" : "&#9650;";
    });

    // Update count
    const wrapper = table.closest(".table-wrapper");
    if (wrapper) {
        const countDiv = wrapper.nextElementSibling;
        if (countDiv && countDiv.classList.contains("table-count")) {
            countDiv.textContent = `${rows.length} of ${dt.rows.length} rows`;
        }
    }

    // Re-bind only tbody row clicks and expandable cells (not filter inputs or sort headers)
    table.querySelectorAll("tr[data-clickable]").forEach(tr => {
        tr.addEventListener("click", (e) => {
            if (_isInteractiveTableTarget(e.target)) return;
            const idx = parseInt(tr.dataset.rowIdx);
            if (dt.opts && dt.opts.onRowClick && dt._displayRows) {
                dt.opts.onRowClick(dt._displayRows[idx]);
            }
        });
    });
    table.querySelectorAll("td .cell-expandable").forEach(el => {
        el.addEventListener("dblclick", (e) => {
            e.stopPropagation();
            el.classList.toggle("expanded");
        });
    });
}


// ── Source detail panel ──

function _viewPathBtn(filePath) {
    if (!filePath) return "";
    return `<button class="btn-xs btn-outline view-path-btn" data-path="${esc(filePath)}" title="Open containing folder">View</button>`;
}

async function showSourceDetail(source) {
    const existing = $("#source-detail");
    if (existing) existing.remove();

    const historyEndpoint = `/api/query-history/materialized-view/${source.id}`;
    const [reports, queryHistory] = await Promise.all([
        api(`/api/sources/${source.id}/reports`),
        api(historyEndpoint).catch(() => []),
    ]);
    const parsed = parseSourceName(source);

    const panel = document.createElement("div");
    panel.id = "source-detail";
    panel.className = "source-detail-panel";

    const reportRows = reports.length > 0
        ? reports.map(r => `
            <tr>
                <td><strong>${esc(r.name)}</strong></td>
                <td style="color:var(--text-muted)">${esc(r.table_name) || "-"}</td>
                <td style="color:var(--text-muted)">${esc(r.owner) || "-"}</td>
            </tr>
        `).join("")
        : '<tr><td colspan="3" class="empty-state" style="border:none">No reports linked to this source</td></tr>';

    panel.innerHTML = `
        <div class="source-detail-header">
            <h2>${esc(parsed.shortName)}</h2>
            <button class="btn-outline" id="btn-close-detail">&times; Close</button>
        </div>
        <div class="detail-grid">
            <div class="detail-item"><div class="detail-label">Type</div>${typeBadge(source.type)}</div>
            <div class="detail-item"><div class="detail-label">Status</div>${statusBadge(source.status)}</div>
            <div class="detail-item"><div class="detail-label">Last Updated</div><span style="color:var(--text)">${source.last_updated ? esc(formatDate(source.last_updated)) : "-"}</span></div>
            <div class="detail-item"><div class="detail-label">Rows</div>${rowCountHtml(source.row_count)}</div>
            <div class="detail-item"><div class="detail-label">Schema</div><span style="color:var(--text)">${esc(parsed.folderSchema)}</span></div>
            <div class="detail-item"><div class="detail-label">Full Location</div><span style="color:var(--text-muted);word-break:break-all;font-size:0.78rem">${esc(parsed.fullLocation)} ${_viewPathBtn(source.connection_info || parsed.fullLocation)}</span></div>
            <div class="detail-item"><div class="detail-label">Owner</div><span style="color:var(--text)">${esc(source.owner) || "-"}</span></div>
            <div class="detail-item"><div class="detail-label">Upstream System</div><span style="color:var(--text)">${esc(source.upstream_name) || "-"}</span></div>
            <div class="detail-item"><div class="detail-label">Upstream Refresh</div><span style="color:var(--text)">${esc(source.upstream_refresh_day) || "-"}</span></div>
            <div class="detail-item"><div class="detail-label">Source Refresh</div><span style="color:var(--text)">${source.refresh_schedule ? 'Weekly - ' + esc(source.refresh_schedule) : "-"}</span></div>
        </div>

        <h2>Reports using this source (${reports.length})</h2>
        <table class="detail-table">
            <thead><tr><th>Report</th><th>Table Name</th><th>Owner</th></tr></thead>
            <tbody>${reportRows}</tbody>
        </table>

        ${queryHistory.length ? `
            <h2>Materialized View Query History</h2>
            <div class="query-history-list">${_queryHistoryListHtml(queryHistory, historyEndpoint, `source-query-${source.id}`)}</div>
        ` : ""}

        <h2>Freshness Rule</h2>
        ${_freshnessRuleFormHtml(source, { prefix: "source-freshness", wide: true })}
    `;

    $("#app").appendChild(panel);
    panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
    $("#btn-close-detail").addEventListener("click", () => panel.remove());

    // View path buttons
    panel.querySelectorAll(".view-path-btn").forEach(btn => {
        btn.addEventListener("click", async (e) => {
            e.stopPropagation();
            const p = btn.dataset.path;
            try {
                await apiPostJson("/api/scanner/open-path", { path: p });
            } catch (err) {
                toast("Could not open path (only works on server machine)");
            }
        });
    });

    _bindFreshnessRuleForm(panel, source, { prefix: "source-freshness" });
    bindQueryDiffButtons(panel);
}


// ── Report detail panel ──

async function showReportDetail(report) {
    // Toggle: if already expanded for this report, collapse it
    const existing = document.querySelector(`.report-expand-row[data-report-id="${report.id}"]`);
    if (existing) { existing.remove(); return; }

    // Collapse any other expanded report
    document.querySelectorAll(".report-expand-row").forEach(r => r.remove());

    // Find the clicked row in the table
    const allRows = document.querySelectorAll("#dt-reports tbody tr[data-clickable]");
    let targetRow = null;
    allRows.forEach(tr => {
        const idx = parseInt(tr.dataset.rowIdx);
        const dt = window._dt["dt-reports"];
        if (dt && dt._displayRows && dt._displayRows[idx] && dt._displayRows[idx].id === report.id) {
            targetRow = tr;
        }
    });

    const historyEndpoint = `/api/query-history/report/${report.id}`;
    const [tables, unusedData, docData, queryHistory] = await Promise.all([
        api(`/api/reports/${report.id}/tables`),
        api(`/api/reports/${report.id}/unused`).catch(() => ({ total_measures: 0, total_columns: 0, total_fields: 0, unused_measures: [], unused_columns: [], unused_tables: [], unused_fields_count: 0, unused_pct: 0, total_tables: 0, unused_tables_count: 0 })),
        api(`/api/documentation?report_id=${report.id}`).catch(() => []),
        api(historyEndpoint).catch(() => []),
    ]);
    let doc = docData.length > 0 ? docData[0] : null;

    const allSources = window._reportPageSources || [];
    const sourceMap = new Map();
    allSources.forEach(s => sourceMap.set(s.id, s));

    const colCount = targetRow ? targetRow.children.length : 8;
    const expandRow = document.createElement("tr");
    expandRow.className = "report-expand-row";
    expandRow.dataset.reportId = report.id;

    // ── Data Sources: group by type, each group collapsible ──
    const typeGroups = {};
    tables.forEach(t => {
        const src = t.source_id ? sourceMap.get(t.source_id) : null;
        const type = src ? (src.type || "Unknown") : "Unlinked";
        if (!typeGroups[type]) typeGroups[type] = [];
        typeGroups[type].push({ table: t, source: src });
    });
    const typeSummary = Object.entries(typeGroups)
        .map(([type, items]) => `${type} (${items.length})`)
        .join(", ");

    let dsGroupIdx = 0;
    const groupedSourcesHtml = Object.entries(typeGroups).map(([type, items]) => {
        const gid = `ds-group-${dsGroupIdx++}`;
        return `
        <div class="rx-section rx-l2">
            <div class="rx-toggle" data-target="${gid}">
                <span class="rx-arrow">&#9656;</span> ${esc(type)} <span class="rx-count">(${items.length})</span>
            </div>
            <div class="rx-body" id="${gid}" style="display:none">
                ${items.map(({ table: t, source: src }) => {
                    const srcName = src ? (shortNameFromPath(src.name) || src.name) : (t.source_name || "no linked source");
                    return `<div class="report-source-item rx-l3${src ? ' report-source-clickable' : ''}" ${src ? `data-source-id="${src.id}"` : ''}>
                        <span class="report-source-table">${t.table_name}</span>
                        <span class="report-source-arrow">&rarr;</span>
                        <span class="report-source-name">${srcName}</span>
                        ${src && src.last_updated ? `<span style="color:var(--text-dim);font-size:0.72rem;margin-left:auto">${timeAgo(src.last_updated)}</span>` : ''}
                    </div>`;
                }).join("")}
            </div>
        </div>`;
    }).join("");

    // ── Documentation: each field collapsible ──
    const docSections = [];
    const _ds = (label, id, content, badge) => {
        if (!content) return;
        docSections.push({ label, id, content, badge });
    };
    _ds("Purpose", "doc-s-purpose", doc?.business_purpose ? renderMd(doc.business_purpose) : null);
    _ds("Audience", "doc-s-audience", doc?.business_audience ? renderMd(doc.business_audience) : null);
    _ds("Key Formulas", "doc-s-formulas", doc?.technical_transformations ? `<div style="white-space:pre-wrap;font-size:0.8rem">${esc(doc.technical_transformations)}</div>` : null);

    const docFieldsHtml = docSections.length > 0
        ? docSections.map(s => `
            <div class="rx-section rx-l2">
                <div class="rx-toggle" data-target="${s.id}">
                    <span class="rx-arrow">&#9656;</span> ${s.label} <span class="badge badge-green" style="font-size:0.58rem;margin-left:0.3rem">filled</span>
                </div>
                <div class="rx-body" id="${s.id}" style="display:none">
                    <div class="rx-l3 doc-text-block">${s.content}</div>
                </div>
            </div>`).join("")
        : '<div class="rx-l2" style="color:var(--text-dim);font-size:0.78rem;padding:0.3rem 0">No documentation yet.</div>';

    // Count unfilled for context
    const allDocLabels = ["Purpose", "Audience", "Key Formulas"];
    const filledCount = docSections.length;
    const unfilledCount = allDocLabels.length - filledCount;

    // Doc %
    const docPct = Math.round((filledCount / 3) * 100);
    const docPctCls = docPct === 100 ? 'badge-green' : docPct >= 50 ? 'badge-yellow' : 'badge-muted';

    // Known Issues (separate from documentation)
    const hasKnownIssues = doc?.technical_known_issues && doc.technical_known_issues.trim();
    const queryChangeCount = queryHistory.reduce(
        (total, group) => total + (group.versions || []).filter(version => !version.is_baseline).length,
        0,
    );

    const docEditHtml = `
        <div class="doc-inline-edit">
            <label>Purpose - Why does this report exist?</label><textarea id="doc-e-purpose" rows="2">${esc(doc?.business_purpose || "")}</textarea>
            <label>Audience - Who uses it and how?</label><textarea id="doc-e-audience" rows="2">${esc(doc?.business_audience || "")}</textarea>
            <label>Key Formulas - Plain English, not DAX</label><textarea id="doc-e-transforms" rows="4">${esc(doc?.technical_transformations || "")}</textarea>
            <div style="display:flex;gap:0.5rem;margin-top:0.5rem">
                <button class="btn-outline" id="doc-e-save">Save</button>
                <button class="btn-outline" id="doc-e-cancel">Cancel</button>
            </div>
        </div>
    `;

    // ── Optimization ──
    const unusedMC = unusedData.unused_measures.length + unusedData.unused_columns.length;
    const hasUnusedData = unusedData.total_fields > 0 || unusedData.total_tables > 0;
    const optimizationInner = hasUnusedData ? `
        <div class="rx-section rx-l2">
            <div class="rx-toggle" data-target="unused-mc">
                <span class="rx-arrow">&#9656;</span> Unused Measures / Columns <span class="rx-count">(${unusedMC} of ${unusedData.total_fields})</span>
                ${unusedMC > 0
                    ? `<span class="badge badge-yellow" style="margin-left:0.35rem;font-size:0.58rem">${unusedData.unused_pct}%</span>`
                    : `<span class="badge badge-green" style="margin-left:0.35rem;font-size:0.58rem">all used</span>`}
            </div>
            <div class="rx-body" id="unused-mc" style="display:none">
                ${unusedData.unused_measures.length > 0 ? unusedData.unused_measures.map(m => `
                    <div class="unused-measure-item rx-l3">
                        <span class="unused-measure-name">${m.name}</span>
                        <span class="unused-measure-table">${m.table_name}</span>
                        ${m.dax ? `<span class="unused-measure-dax" style="display:none">${m.dax.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</span>` : ''}
                    </div>`).join('') : ''}
                ${unusedData.unused_columns.length > 0 ? unusedData.unused_columns.map(c => `
                    <div class="unused-measure-item rx-l3">
                        <span class="unused-measure-name">${c.name}</span>
                        <span class="unused-measure-table">${c.table_name}</span>
                    </div>`).join('') : ''}
            </div>
        </div>
        <div class="rx-section rx-l2">
            <div class="rx-toggle" data-target="unused-tables">
                <span class="rx-arrow">&#9656;</span> Unused Tables <span class="rx-count">(${unusedData.unused_tables_count} of ${unusedData.total_tables})</span>
            </div>
            <div class="rx-body" id="unused-tables" style="display:none">
                ${unusedData.unused_tables.length > 0
                    ? unusedData.unused_tables.map(t => `<div class="unused-measure-item rx-l3"><span class="unused-measure-name">${t}</span></div>`).join('')
                    : '<div class="rx-l3" style="color:var(--green);font-size:0.78rem">All tables referenced</div>'}
            </div>
        </div>
    ` : '<div class="rx-l2" style="color:var(--text-dim);font-size:0.78rem">No scan data</div>';

    // ── Assemble ──
    expandRow.innerHTML = `<td colspan="${colCount}" class="report-expand-cell">
        <div class="report-expand-content">
            <div style="display:flex;gap:0.5rem;margin-bottom:0.5rem">
                ${report.powerbi_url ? `<a href="${esc(report.powerbi_url)}" target="_blank" rel="noopener" class="btn-outline" style="font-size:0.72rem;text-decoration:none" onclick="event.stopPropagation()">View in Power BI</a>` : ''}
                ${report.kind === "html" && report.site_url ? `<a href="${esc(report.site_url)}" target="_blank" rel="noopener noreferrer" class="btn-outline" style="font-size:0.72rem;text-decoration:none" onclick="event.stopPropagation()">Open published site</a>` : ''}
                ${report.kind === "html" && report.repository_url ? `<a href="${esc(report.repository_url)}" target="_blank" rel="noopener noreferrer" class="btn-outline" style="font-size:0.72rem;text-decoration:none" onclick="event.stopPropagation()">Repository</a>` : ''}
                <button class="btn-outline btn-lineage-nav" data-report-id="${report.id}" style="font-size:0.72rem">View Lineage</button>
            </div>
            ${report.kind === "html" ? `<p class="rx-l2" style="font-size:0.8rem;margin-bottom:0.5rem">HTML report, refreshed by ${report.refresh_flow_id ? `Flow <a href="#flows" onclick="event.stopPropagation()">${esc(report.refresh_flow_name || "")}</a>` : "a Flow that was deleted"} · ${esc(report.frequency || "Manual")}${report.last_refresh_at ? ` · last refresh ${esc(report.last_refresh_status || "")} ${esc(timeAgo(report.last_refresh_at))}` : " · not refreshed yet"}${report.last_published ? ` · last published ${esc(timeAgo(report.last_published))}` : ""}. A push to GitHub does not mean GitHub Pages has finished deploying.</p>` : ''}
            ${report.pbi_refresh_error ? `<div class="alerts-refresh-error"><strong>PBI Refresh Error:</strong> ${esc(report.pbi_refresh_error)}</div>` : ''}
            <div class="rx-section rx-l1">
                <div class="rx-toggle" data-target="ds-list">
                    <span class="rx-arrow">&#9656;</span> Data Sources <span class="rx-count">(${tables.length})</span>
                    <span style="font-size:0.72rem;color:var(--text-dim);font-weight:400;margin-left:0.5rem">${typeSummary}</span>
                </div>
                <div class="rx-body" id="ds-list" style="display:none">${groupedSourcesHtml}</div>
            </div>

            <div class="rx-section rx-l1">
                <div class="rx-toggle" data-target="query-history-section">
                    <span class="rx-arrow">&#9656;</span> Query History
                    <span class="rx-count">(${queryHistory.length} table${queryHistory.length === 1 ? "" : "s"})</span>
                    ${queryChangeCount ? `<span class="badge badge-yellow" style="margin-left:0.35rem;font-size:0.58rem">${queryChangeCount} change${queryChangeCount === 1 ? "" : "s"}</span>` : ""}
                </div>
                <div class="rx-body query-history-list" id="query-history-section" style="display:none">
                    ${_queryHistoryListHtml(queryHistory, historyEndpoint, `report-query-${report.id}`)}
                </div>
            </div>

            <div class="rx-section rx-l1">
                <div class="rx-toggle" data-target="doc-section">
                    <span class="rx-arrow">&#9656;</span> Documentation <span class="badge ${docPctCls}" style="margin-left:0.35rem;font-size:0.58rem">${docPct}%</span>
                    ${unfilledCount > 0 ? `<span style="font-size:0.72rem;color:var(--text-dim);font-weight:400;margin-left:0.5rem">${unfilledCount} unfilled</span>` : ''}
                </div>
                <div class="rx-body" id="doc-section" style="display:none">
                    <div id="doc-view-area">
                        ${docFieldsHtml}
                        <div class="rx-l2" style="display:flex;gap:0.5rem;margin-top:0.5rem;padding:0.25rem 0">
                            <button class="btn-outline" id="btn-doc-inline-edit" style="font-size:0.72rem">Edit</button>
                            <button class="btn-outline" id="btn-doc-inline-suggest" style="font-size:0.72rem" title="Pre-fill with Python extraction">Auto-fill</button>
                            <button class="btn-outline" id="btn-doc-ai-suggest" style="font-size:0.72rem" title="Generate with AI">AI Suggest</button>
                        </div>
                    </div>
                    <div id="doc-edit-area" style="display:none">${docEditHtml}</div>
                </div>
            </div>

            <div class="rx-section rx-l1">
                <div class="rx-toggle" data-target="known-issues-section">
                    <span class="rx-arrow">&#9656;</span> Known Issues
                    ${hasKnownIssues
                        ? '<span class="badge badge-yellow" style="margin-left:0.35rem;font-size:0.58rem">flagged</span>'
                        : '<span style="font-size:0.72rem;color:var(--text-dim);font-weight:400;margin-left:0.5rem">none</span>'}
                </div>
                <div class="rx-body" id="known-issues-section" style="display:none">
                    ${hasKnownIssues
                        ? `<div class="rx-l2 doc-text-block">${renderMd(doc.technical_known_issues)}</div>`
                        : ''}
                    <div class="rx-l2" style="padding:0.25rem 0">
                        <button class="btn-outline" id="btn-ki-edit" style="font-size:0.72rem">${hasKnownIssues ? 'Edit' : 'Add Issue'}</button>
                    </div>
                    <div id="ki-edit-area" style="display:none;padding:0.25rem 0" class="rx-l2">
                        <textarea id="ki-textarea" rows="3" style="width:100%;font-size:0.8rem;background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:4px;padding:0.4rem">${esc(doc?.technical_known_issues || "")}</textarea>
                        <div style="display:flex;gap:0.5rem;margin-top:0.4rem">
                            <button class="btn-outline" id="ki-save" style="font-size:0.72rem">Save</button>
                            <button class="btn-outline" id="ki-cancel" style="font-size:0.72rem">Cancel</button>
                        </div>
                    </div>
                </div>
            </div>

            <div class="rx-section rx-l1">
                <div class="rx-toggle" data-target="optimization-section">
                    <span class="rx-arrow">&#9656;</span> Optimization
                    ${unusedMC + unusedData.unused_tables_count > 0
                        ? `<span class="badge badge-yellow" style="margin-left:0.35rem;font-size:0.58rem">${unusedMC + unusedData.unused_tables_count} unused</span>`
                        : `<span class="badge badge-green" style="margin-left:0.35rem;font-size:0.58rem">clean</span>`}
                </div>
                <div class="rx-body" id="optimization-section" style="display:none">${optimizationInner}</div>
            </div>

        </div>
    </td>`;

    if (targetRow) {
        targetRow.after(expandRow);
    } else {
        const tbody = document.querySelector("#dt-reports tbody");
        if (tbody) tbody.appendChild(expandRow);
    }

    // ── Bind all collapsible toggles ──
    expandRow.querySelectorAll(".rx-toggle[data-target]").forEach(toggle => {
        toggle.addEventListener("click", () => {
            const body = expandRow.querySelector(`#${toggle.dataset.target}`);
            if (!body) return;
            const showing = body.style.display !== "none";
            body.style.display = showing ? "none" : "";
            const arrow = toggle.querySelector(".rx-arrow");
            if (arrow) arrow.innerHTML = showing ? "&#9656;" : "&#9662;";
        });
    });
    bindQueryDiffButtons(expandRow);

    // Clickable sources -> navigate to source detail
    expandRow.querySelectorAll(".report-source-clickable").forEach(el => {
        el.addEventListener("click", async (e) => {
            e.stopPropagation();
            const srcId = parseInt(el.dataset.sourceId);
            const src = sourceMap.get(srcId);
            if (src) { await navigate("sources"); showSourceDetail(src); }
        });
    });

    // Unused measure items - click to show/hide DAX
    expandRow.querySelectorAll(".unused-measure-item").forEach(el => {
        const dax = el.querySelector(".unused-measure-dax");
        if (dax) {
            el.style.cursor = "pointer";
            el.addEventListener("click", () => {
                dax.style.display = dax.style.display === "none" ? "block" : "none";
            });
        }
    });

    // Lineage button
    expandRow.querySelectorAll(".btn-lineage-nav").forEach(btn => {
        btn.addEventListener("click", async (e) => {
            e.stopPropagation();
            await navigate("lineage");
            const sel = document.getElementById("lineage-report-select");
            if (sel) { sel.value = report.id; sel.dispatchEvent(new Event("change")); }
        });
    });

    // ── Documentation inline edit ──
    const docViewArea = expandRow.querySelector("#doc-view-area");
    const docEditArea = expandRow.querySelector("#doc-edit-area");

    expandRow.querySelector("#btn-doc-inline-edit")?.addEventListener("click", (e) => {
        e.stopPropagation();
        docViewArea.style.display = "none";
        docEditArea.style.display = "";
    });

    expandRow.querySelector("#doc-e-cancel")?.addEventListener("click", (e) => {
        e.stopPropagation();
        docEditArea.style.display = "none";
        docViewArea.style.display = "";
    });

    expandRow.querySelector("#doc-e-save")?.addEventListener("click", async (e) => {
        e.stopPropagation();
        e.target.disabled = true;
        const body = {
            report_id: report.id,
            title: report.name,
            business_purpose: expandRow.querySelector("#doc-e-purpose").value.trim() || null,
            business_audience: expandRow.querySelector("#doc-e-audience").value.trim() || null,
            technical_transformations: expandRow.querySelector("#doc-e-transforms").value.trim() || null,
        };
        try {
            if (doc) {
                await apiPatch(`/api/documentation/${doc.id}`, body);
            } else {
                body.status = "draft";
                body.linked_entities = [{ entity_type: "report", entity_id: report.id }];
                const created = await apiPostJson("/api/documentation", body);
                doc = created;
            }
            toast("Documentation saved");
            expandRow.remove();
            showReportDetail(report);
        } catch (err) {
            toast("Save failed: " + err.message);
            e.target.disabled = false;
        }
    });

    // Auto-fill (Python extraction)
    expandRow.querySelector("#btn-doc-inline-suggest")?.addEventListener("click", async (e) => {
        e.stopPropagation();
        e.target.disabled = true;
        e.target.textContent = "Loading...";
        try {
            const s = await api(`/api/documentation/suggest/${report.id}`);
            docViewArea.style.display = "none";
            docEditArea.style.display = "";
            if (s.technical_transformations) expandRow.querySelector("#doc-e-transforms").value = s.technical_transformations;
            toast("Technical fields pre-filled. Add business context and save.");
        } catch (err) { toast("Auto-fill failed: " + err.message); }
        finally { e.target.disabled = false; e.target.textContent = "Auto-fill"; }
    });

    // AI Suggest (LLM-powered)
    expandRow.querySelector("#btn-doc-ai-suggest")?.addEventListener("click", async (e) => {
        e.stopPropagation();
        e.target.disabled = true;
        e.target.textContent = "Generating...";
        try {
            const s = await apiPost(`/api/documentation/ai-suggest/${report.id}`);
            docViewArea.style.display = "none";
            docEditArea.style.display = "";
            if (s.purpose) expandRow.querySelector("#doc-e-purpose").value = s.purpose;
            if (s.formulas) expandRow.querySelector("#doc-e-transforms").value = s.formulas;
            toast("AI suggestions filled in. Review and save.");
        } catch (err) { toast("AI suggest failed: " + err.message); }
        finally { e.target.disabled = false; e.target.textContent = "AI Suggest"; }
    });

    // ── Known Issues edit/save ──
    expandRow.querySelector("#btn-ki-edit")?.addEventListener("click", (e) => {
        e.stopPropagation();
        const editArea = expandRow.querySelector("#ki-edit-area");
        editArea.style.display = editArea.style.display === "none" ? "" : "none";
    });

    expandRow.querySelector("#ki-cancel")?.addEventListener("click", (e) => {
        e.stopPropagation();
        expandRow.querySelector("#ki-edit-area").style.display = "none";
    });

    expandRow.querySelector("#ki-save")?.addEventListener("click", async (e) => {
        e.stopPropagation();
        e.target.disabled = true;
        const kiText = expandRow.querySelector("#ki-textarea").value.trim() || null;
        try {
            if (doc) {
                await apiPatch(`/api/documentation/${doc.id}`, { technical_known_issues: kiText });
            } else {
                const created = await apiPostJson("/api/documentation", {
                    report_id: report.id, title: report.name, status: "draft",
                    technical_known_issues: kiText,
                    linked_entities: [{ entity_type: "report", entity_id: report.id }],
                });
                doc = created;
            }
            toast("Known issues saved");
            expandRow.remove();
            showReportDetail(report);
        } catch (err) {
            toast("Save failed: " + err.message);
            e.target.disabled = false;
        }
    });
}

function _visualTypeLabel(type) {
    const labels = {
        barChart: "Bar", clusteredBarChart: "Bar", stackedBarChart: "Bar",
        columnChart: "Column", clusteredColumnChart: "Column", stackedColumnChart: "Column",
        lineChart: "Line", areaChart: "Area", lineClusteredColumnComboChart: "Combo",
        lineStackedColumnComboChart: "Combo",
        pieChart: "Pie", donutChart: "Donut", treemap: "Treemap",
        card: "Card", multiRowCard: "Multi Card", kpi: "KPI",
        tableEx: "Table", pivotTable: "Matrix", table: "Table",
        slicer: "Slicer", advancedSlicerVisual: "Slicer",
        map: "Map", filledMap: "Filled Map", shape: "Shape",
        gauge: "Gauge", waterfallChart: "Waterfall", funnel: "Funnel",
        ribbonChart: "Ribbon", scatterChart: "Scatter",
        decompositionTreeVisual: "Decomp Tree", cardVisual: "Card",
        textbox: "Text", image: "Image", actionButton: "Button",
    };
    return labels[type] || type || "Visual";
}

function _autoVisualTitle(v) {
    // Generate a descriptive label from field references
    if (!v.fields || v.fields.length === 0) return '<span style="color:var(--text-dim)">(no fields)</span>';
    const fieldNames = v.fields.map(f => f.field.replace(/_/g, ' '));
    const label = fieldNames.slice(0, 3).join(', ') + (fieldNames.length > 3 ? ` +${fieldNames.length - 3}` : '');
    return `<span style="color:var(--text-dim)">${label}</span>`;
}


// ── Pages ──

// The dashboard opens with Flows, SQL tables and data issues (data_overview.js);
// the Power BI reports and sources follow.
async function renderDashboard() {
    const [overview, reports] = await Promise.all([window.DataOverview.render(), renderReportsOverview()]);
    return `${overview}<h2 class="ov-reports-title">Power BI reports and sources</h2>${reports}`;
}

async function renderReportsOverview() {
    const [data, sources, reports, actions, healthTrend, people, userActivity] = await Promise.all([
        api("/api/dashboard"),
        api("/api/sources"),
        api("/api/reports"),
        api("/api/actions"),
        api("/api/schedules/health-trend"),
        api("/api/people"),
        api("/api/dashboard/user-activity"),
    ]);
    const scan = data.last_scan;
    window._dashboardData = data;
    window._healthTrend = healthTrend;

    const total = data.sources_total;
    const hasSources = total > 0;
    const allUnknown = hasSources && data.sources_fresh === 0 && data.sources_stale === 0 && data.sources_outdated === 0;
    const freshPct = hasSources ? pct(data.sources_fresh, total) : 0;
    const outdatedPct = hasSources ? pct(data.sources_outdated, total) : 0;
    const unknownPct = hasSources ? 100 - freshPct - outdatedPct : 0;

    // Health label
    let healthLabel;
    if (!hasSources) healthLabel = "No sources yet";
    else if (allUnknown) healthLabel = "Not yet probed";
    else healthLabel = freshPct + "% healthy";

    // Store for click-through navigation
    window._dashboardSources = sources;
    window._dashboardReports = reports;
    window._dashboardActions = actions;
    window._dashboardPeople = people;
    window._dashboardUserActivity = userActivity;

    return `
        <div class="stat-grid">
            <div class="stat-card card-purple stat-card-clickable" data-navigate="reports" role="button" tabindex="0" aria-label="Reports: ${data.reports_total} total">
                <div class="stat-label">Reports</div>
                <div class="stat-value">${data.reports_total}</div>
                <div class="stat-breakdown">
                    <span class="stat-dot dot-green" title="All data sources are fresh and up to date">${reports.filter(r => r.status === "healthy").length} healthy</span>
                    <span class="stat-dot dot-red" title="Data sources are past freshness threshold">${reports.filter(r => r.status === "degraded" || r.status === "at risk").length} degraded</span>
                    ${reports.filter(r => r.status === "unknown").length ? `<span class="stat-dot dot-yellow" title="Status has not been probed yet">${reports.filter(r => r.status === "unknown").length} unknown</span>` : ""}
                </div>
                <div class="stat-card-link">View &rarr;</div>
            </div>
            <div class="stat-card card-blue stat-card-clickable${data.sources_outdated > 0 ? ' pulse-border-red' : ''}" data-navigate="sources" role="button" tabindex="0" aria-label="Total Sources: ${data.sources_total}, ${data.sources_fresh} healthy, ${data.sources_outdated} degraded">
                <div class="stat-label">Total Sources</div>
                <div class="stat-value">${data.sources_total}</div>
                <div class="stat-breakdown">
                    <span class="stat-dot dot-green stat-filter" data-filter="healthy" title="Data updated within freshness threshold">${data.sources_fresh} healthy</span>
                    <span class="stat-dot dot-red stat-filter" data-filter="degraded" title="Data past freshness threshold">${data.sources_outdated} degraded</span>
                    ${data.sources_unknown ? `<span class="stat-dot dot-yellow stat-filter" data-filter="unknown" title="Source has not been probed yet or has no rule">${data.sources_unknown} unknown</span>` : ""}
                </div>
                <div class="stat-card-link">View &rarr;</div>
            </div>
            <div class="stat-card ${data.alerts_active > 0 ? 'card-red pulse-border-red' : 'card-green'} stat-card-clickable" data-scroll-to="dashboard-alerts" role="button" tabindex="0" aria-label="Active Alerts: ${data.alerts_active}">
                <div class="stat-label">Active Alerts</div>
                <div class="stat-value">${data.alerts_active}</div>
                <div class="stat-card-link">View &darr;</div>
            </div>
            <div class="stat-card ${scan?.status === "completed_with_warnings" ? "card-yellow" : "card-green"} stat-card-clickable" data-navigate="scanner" role="button" tabindex="0" aria-label="Last Scan: ${scan ? timeAgo(scan.started_at) : 'never'}" title="Click to view scanner details and trigger new scans">
                <div class="stat-label">Last Scan</div>
                <div class="stat-value" style="font-size:1.1rem">${scan ? timeAgo(scan.started_at) : "never"}</div>
                ${scan ? `<div class="stat-breakdown">${_scanRunStatusHtml(scan)} &middot; ${scan.reports_scanned} reports &middot; ${scan.sources_found} sources</div>` : ""}
                <div class="stat-card-link">View &rarr;</div>
            </div>
        </div>

        <div class="health-bar-container">
            <div style="display:flex;justify-content:space-between;align-items:center">
                <h2 style="margin-bottom:0" title="Freshness status of all registered data sources">Source Health</h2>
                <span style="color:var(--text-dim);font-size:0.78rem" title="Healthy = within freshness threshold. Degraded = past threshold.">${healthLabel}</span>
            </div>
            ${!hasSources ? `
            <div class="health-bar">
                <div class="segment segment-muted" style="width:100%"></div>
            </div>
            <div style="text-align:center;color:var(--text-dim);font-size:0.78rem;margin-top:0.5rem">Run a scan to discover data sources</div>
            ` : allUnknown ? `
            <div class="health-bar">
                <div class="segment segment-yellow" style="width:100%"></div>
            </div>
            <div style="text-align:center;color:var(--text-dim);font-size:0.78rem;margin-top:0.5rem">${total} sources discovered  - probe to check freshness</div>
            ` : `
            <div class="health-bar">
                ${freshPct > 0 ? `<div class="segment segment-green segment-clickable" data-tooltip="${data.sources_fresh} healthy (${freshPct}%)" data-filter="healthy" style="width:${freshPct}%"></div>` : ""}
                ${outdatedPct > 0 ? `<div class="segment segment-red segment-clickable" data-tooltip="${data.sources_outdated} degraded (${outdatedPct}%)" data-filter="degraded" style="width:${outdatedPct}%"></div>` : ""}
                ${unknownPct > 0 ? `<div class="segment segment-yellow" data-tooltip="${data.sources_unknown || 0} unknown (${unknownPct}%)" style="width:${unknownPct}%"></div>` : ""}
            </div>
            <div class="health-tooltip" id="health-tooltip"></div>
            <div class="health-legend">
                <span class="stat-dot dot-green">${data.sources_fresh} Healthy</span>
                <span class="stat-dot dot-red">${data.sources_outdated} Degraded</span>
                ${data.sources_unknown ? `<span class="stat-dot dot-yellow">${data.sources_unknown} Unknown</span>` : ""}
            </div>
            `}
        </div>

        <div class="dashboard-trend">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:0.4rem">
                <h2 style="margin:0">Health Trend <span style="font-weight:400;font-size:0.78rem;color:var(--text-dim)">past 30 days</span></h2>
            </div>
            <div class="alert-trend-container" style="position:relative">
                <canvas id="health-trend-canvas" height="120" role="img" aria-label="Health trend chart showing source freshness over the past 30 days"></canvas>
                <div id="health-trend-tooltip" class="chart-tooltip"></div>
            </div>
        </div>

        ${renderUserActivityTable(userActivity)}

        <div id="dashboard-alerts" class="dashboard-alerts-section">
            ${renderDashboardAlertsSection(actions, people)}
        </div>
    `;
}

function renderUserActivityTable(rows) {
    const activity = [...(rows || [])].sort((a, b) =>
        (b.action_count || 0) - (a.action_count || 0) ||
        String(b.last_action_at || "").localeCompare(String(a.last_action_at || "")) ||
        String(a.actor || "").localeCompare(String(b.actor || ""))
    );
    const totalActions = activity.reduce((sum, row) => sum + Number(row.action_count || 0), 0);

    const bodyHtml = activity.length
        ? `
            <div class="user-activity-table-wrap">
                <table class="user-activity-table">
                    <thead>
                        <tr>
                            <th>User</th>
                            <th style="text-align:right">Actions last 7d</th>
                            <th>Last action</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${activity.map((row, index) => `
                            <tr>
                                <td>
                                    <span class="user-activity-rank">${index + 1}</span>
                                    <span class="user-activity-name">${esc(row.actor || "Unregistered")}</span>
                                </td>
                                <td style="text-align:right"><strong>${fmtInt(row.action_count || 0)}</strong></td>
                                <td>${row.last_action_at ? timeAgo(row.last_action_at) : "-"}</td>
                            </tr>
                        `).join("")}
                    </tbody>
                </table>
            </div>
        `
        : '<div class="empty-state" style="padding:1.1rem">No user activity in the last 7 days</div>';

    return `
        <section class="user-activity-panel" aria-label="Actions per user">
            <div class="user-activity-header">
                <div>
                    <h2>Actions Per User</h2>
                    <span>Last 7 days, ranked by configuration activity</span>
                </div>
                <strong>${fmtInt(totalActions)} total</strong>
            </div>
            ${bodyHtml}
        </section>
    `;
}

function renderFixFirstPanel(openActions) {
    const picks = [...openActions]
        .filter(a => a.triage_rank)
        .sort((a, b) => (a.triage_rank || 999) - (b.triage_rank || 999))
        .slice(0, 3);
    if (picks.length === 0) return "";

    const ctaHtml = (a) => {
        const label = esc(a.triage_cta || "Open details");
        if (a.triage_cta === "Assign owner") {
            return `<button type="button" class="fix-first-cta fix-first-focus-owner" data-action-id="${a.id}">${label}</button>`;
        }
        if (a.asset_type === "source" && a.asset_id) {
            return `<button type="button" class="fix-first-cta alerts-source-link" data-source-id="${a.asset_id}">${label}</button>`;
        }
        if (a.asset_type === "report" && a.asset_id) {
            return `<button type="button" class="fix-first-cta alerts-go-report" data-report-id="${a.asset_id}">${label}</button>`;
        }
        return `<button type="button" class="fix-first-cta fix-first-focus-owner" data-action-id="${a.id}">${label}</button>`;
    };

    const items = picks.map(a => {
        const assetName = alertAssetDisplayName(a);
        const reasons = (a.triage_reasons || []).slice(0, 3).map(r => `<span>${esc(r)}</span>`).join("");
        return `
            <div class="fix-first-item">
                <div class="fix-first-rank">${a.triage_rank}</div>
                <div class="fix-first-body">
                    <div class="fix-first-title-row">
                        ${alertAssetLogo(a)}
                        <strong>${esc(assetName)}</strong>
                        ${actionTypeBadge(a.type)}
                    </div>
                    <div class="fix-first-reasons">${reasons}</div>
                </div>
                <div class="fix-first-metrics">
                    <span class="impact-pill" title="Views in the last 30 days">${fmtInt(a.impact_views_30d || 0)}</span>
                    ${ctaHtml(a)}
                </div>
            </div>
        `;
    }).join("");

    return `
        <section class="fix-first-panel" aria-label="Fix this first">
            <div class="fix-first-header">
                <div>
                    <h3>Fix This First</h3>
                    <span>Ranked by views, issue type, time since detection, and ownership.</span>
                </div>
            </div>
            <div class="fix-first-list">${items}</div>
        </section>
    `;
}

function renderDashboardAlertsSection(actions, people) {
    const biPeople = people.filter(p => p.role === "BI").map(p => p.name);

    // The scanner controls whether an alert remains active.
    const activeActions = actions.filter(a => a.status !== "resolved" && a.status !== "expected");
    const unassignedCount = activeActions.filter(a => !a.assigned_to).length;

    // Per-person active counts
    const personCounts = {};
    biPeople.forEach(p => { personCounts[p] = 0; });
    activeActions.forEach(a => {
        if (a.assigned_to && personCounts[a.assigned_to] !== undefined) {
            personCounts[a.assigned_to]++;
        }
    });

    const chipsHtml = `
        <button class="alerts-chip active" data-filter-person="all">All <span class="alerts-chip-count">${activeActions.length}</span></button>
        <button class="alerts-chip" data-filter-person="__unassigned__">Unassigned <span class="alerts-chip-count">${unassignedCount}</span></button>
        ${biPeople.map(p => `
            <button class="alerts-chip" data-filter-person="${esc(p)}">${esc(p)} <span class="alerts-chip-count">${personCounts[p]}</span></button>
        `).join("")}
    `;

    const tableHtml = renderDashboardAlertsTable(actions, biPeople, "all");
    const fixFirstHtml = renderFixFirstPanel(activeActions);

    return `
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:0.6rem;flex-wrap:wrap;gap:0.5rem">
            <h2 style="margin:0">Alerts</h2>
            <span style="color:var(--text-dim);font-size:0.78rem">Sorted by views, then first detected</span>
        </div>
        ${fixFirstHtml}
        <div class="alerts-chips">${chipsHtml}</div>
        <div id="dashboard-alerts-tbody-wrap">${tableHtml}</div>
    `;
}

function renderDashboardAlertsTable(actions, biPeople, personFilter) {
    let filtered = actions.filter(a => a.status !== "resolved" && a.status !== "expected");
    if (personFilter && personFilter !== "all") {
        if (personFilter === "__unassigned__") {
            filtered = filtered.filter(a => !a.assigned_to);
        } else {
            filtered = filtered.filter(a => a.assigned_to === personFilter);
        }
    }

    if (filtered.length === 0) {
        return '<div class="empty-state" style="padding:1.5rem">No active alerts for this filter</div>';
    }

    const ownerOptions = (currentOwner) => `
        <option value=""${!currentOwner ? ' selected' : ''}>Unassigned</option>
        ${biPeople.map(p => `<option value="${esc(p)}"${p === currentOwner ? ' selected' : ''}>${esc(p)}</option>`).join("")}
    `;

    const rows = filtered.map(a => {
        const assetName = alertAssetDisplayName(a);
        const linkData = a.asset_type === "source"
            ? `alerts-source-link" data-source-id="${a.asset_id}`
            : a.asset_type === "report"
            ? `alerts-go-report" data-report-id="${a.asset_id}`
            : null;

        // Secondary info under the asset name
        let sub = "";
        if (a.asset_type === "source" && a.top_report_name) {
            sub = `<div style="font-size:0.7rem;color:var(--text-dim);font-weight:400">affects ${esc(a.top_report_name)}${a.report_names.length > 1 ? ` +${a.report_names.length - 1}` : ""}</div>`;
        } else if (a.detail_items && a.detail_items.length > 0) {
            // For schedule_mismatch, show the sources that refreshed after
            const summary = a.detail_items.slice(0, 3).map(d =>
                `${esc(d.name)} (+${d.delta_hours < 48 ? d.delta_hours + 'h' : Math.floor(d.delta_hours / 24) + 'd'})`
            ).join(", ");
            const more = a.detail_items.length > 3 ? ` +${a.detail_items.length - 3}` : "";
            sub = `<div style="font-size:0.7rem;color:var(--text-dim);font-weight:400">newer inputs: ${summary}${more}</div>`;
        }

        const assetBody = `<div class="alerts-asset-body"><div class="alerts-asset-title"><strong>${esc(assetName)}</strong></div>${sub}</div>`;
        const assetCell = linkData
            ? `<a class="alerts-link ${linkData}" title="Open detail">${alertAssetLogo(a)}${assetBody}</a>`
            : `<div class="alerts-asset-plain">${alertAssetLogo(a)}${assetBody}</div>`;

        const degradedSince = a.degraded_since || a.created_at;
        const impact = a.impact_views_30d || 0;
        const deterministicRecommendation = a.recommendation || ({
            pipeline_failed: "Review the failed Pipeline occurrence and its stopped downstream stages before starting a new run.",
            pbi_reconnect: "Reconnect the saved Power BI account, then run the interrupted sync again.",
        })[a.type] || "";
        // Every operational alert has a detail surface.  Deterministic context
        // is available immediately; exact run occurrences and their read-only
        // analysis are loaded only when the person opens the alert.
        const hasExpandable = true;
        const mainRow = `
            <tr class="alerts-row" data-action-id="${a.id}" data-assigned="${esc(a.assigned_to || '')}">
                <td>
                    ${hasExpandable
                        ? `<button type="button" class="alerts-expand-btn" data-action-id="${a.id}" aria-expanded="false" title="Open alert details and analysis"><span class="alerts-expand-label">Details</span><span class="alerts-expand-arrow">&#8250;</span></button>`
                        : '<span class="alerts-expand-spacer"></span>'}
                    <span class="alerts-asset-wrap">${assetCell}</span>
                </td>
                <td style="text-align:right">
                    <span class="impact-pill" title="Views in the last 30 days">${fmtInt(impact)}</span>
                </td>
                <td>
                    <span class="degraded-since" title="${esc(degradedSince || "Unknown")}">${formatDateOnly(degradedSince)}</span>
                </td>
                <td>${actionTypeBadge(a.type, true)}</td>
                <td class="alerts-owner-cell">
                    <select class="dashboard-action-owner-select" data-action-id="${a.id}">
                        ${ownerOptions(a.assigned_to || "")}
                    </select>
                </td>
                <td>
                    <div class="alerts-row-actions">
                        <button type="button" class="alerts-action-btn alerts-notify-sla" data-action-id="${a.id}">Notify SLA</button>
                    </div>
                </td>
            </tr>
        `;

        const sourceLinksHtml = (a.detail_items || []).map(d => {
            const delta = d.delta_hours < 48
                ? `${d.delta_hours}h`
                : `${Math.floor(d.delta_hours / 24)}d`;
            return `<a class="alerts-source-link alerts-detail-source" data-source-id="${d.id}">
                <span class="alerts-source-main">
                    <strong>${esc(d.name)}</strong>
                    <span class="alerts-source-gap">+${delta} after report</span>
                </span>
            </a>`;
        }).join("");
        const queryHistoryEndpoint = _queryHistoryEndpointForAction(a);
        const queryChangesHtml = (a.query_changes || []).map(change => `
            <div class="alerts-query-change">
                <span><strong>${esc(change.artifact_name)}</strong> <span class="badge badge-muted">${esc(String(change.language || "query").toUpperCase())}</span></span>
                ${change.previous_version_id ? `<button type="button" class="btn-outline query-diff-open"
                    data-query-version="${change.version_id}"
                    data-query-previous="${change.previous_version_id}"
                    data-query-history-endpoint="${esc(queryHistoryEndpoint)}">View diff</button>` : ""}
            </div>
        `).join("");

        const overviewHtml = `
            ${a.pbi_refresh_error ? `<div class="alerts-refresh-error"><strong>PBI Refresh Error:</strong> ${esc(a.pbi_refresh_error)}</div>` : ""}
            ${a.notes ? `<div class="alerts-recorded-detail"><strong>Recorded detail:</strong> ${esc(a.notes)}</div>` : ""}
            ${deterministicRecommendation ? `<div class="alerts-recommendation"><strong>Deterministic next step:</strong> ${esc(deterministicRecommendation)}</div>` : ""}
            ${queryChangesHtml ? `<div class="alerts-sources-label">Changed queries:</div><div class="alerts-query-changes">${queryChangesHtml}</div>` : ""}
            ${sourceLinksHtml ? `<div class="alerts-sources-label">Sources refreshed after the report:</div><div class="alerts-sources-list">${sourceLinksHtml}</div>` : ""}
            ${!a.pbi_refresh_error && !a.notes && !deterministicRecommendation && !queryChangesHtml && !sourceLinksHtml
                ? '<p class="alerts-detail-empty">No additional deterministic detail was recorded for this alert.</p>'
                : ""}
        `;

        const expandRow = hasExpandable ? `
            <tr class="alerts-expand-row" data-action-id="${a.id}" style="display:none">
                <td colspan="6" class="alerts-expand-cell">
                    <div class="alerts-detail-grid">
                        <section class="alerts-overview" aria-labelledby="alert-overview-${a.id}">
                            <div class="alerts-detail-heading">
                                <div><span class="alerts-detail-kicker">Alert</span><h3 id="alert-overview-${a.id}">Overview</h3></div>
                                <span class="alerts-detail-status">${esc(a.status || "open")}</span>
                            </div>
                            ${overviewHtml}
                        </section>
                        <section class="alerts-analysis" data-alert-analysis data-action-id="${a.id}" aria-labelledby="alert-analysis-${a.id}">
                            <div class="alerts-detail-heading">
                                <div><span class="alerts-detail-kicker">Read-only</span><h3 id="alert-analysis-${a.id}">Analysis</h3></div>
                                <span class="alerts-analysis-scope">Automatic overall review</span>
                            </div>
                            <p class="alerts-analysis-intro">Metronome automatically asks the local model to assess whether current evidence supports this alert, explain what happened, and suggest a next step. The assessment cannot change or suppress the alert.</p>
                            <div class="alerts-analysis-result" data-alert-analysis-result aria-live="polite">
                                <div class="alerts-occurrence-loading"><span></span>Loading automatic assessment…</div>
                            </div>
                            <details class="alerts-analysis-history">
                                <summary>Evidence occurrences and analysis history</summary>
                                <div class="alerts-occurrences" data-alert-occurrences aria-live="polite">
                                    <p class="alerts-occurrence-note">Open this alert to load its recorded evidence.</p>
                                </div>
                            </details>
                        </section>
                    </div>
                </td>
            </tr>
        ` : "";

        return mainRow + expandRow;
    }).join("");

    return `
        <div class="alerts-table-wrap">
            <table class="alerts-table">
                <thead>
                    <tr>
                        <th style="width:38%">Asset</th>
                        <th style="width:8%;text-align:right">Views</th>
                        <th style="width:13%">First detected</th>
                        <th style="width:16%">Issue</th>
                        <th style="width:17%">Owner</th>
                        <th style="width:8%">Action</th>
                    </tr>
                </thead>
                <tbody>${rows}</tbody>
            </table>
        </div>
    `;
}

function bindDashboardAlerts() {
    // Person filter chips
    document.querySelectorAll(".alerts-chip").forEach(chip => {
        chip.addEventListener("click", () => {
            document.querySelectorAll(".alerts-chip").forEach(c => c.classList.remove("active"));
            chip.classList.add("active");
            const person = chip.dataset.filterPerson;
            const actions = window._dashboardActions || [];
            const people = window._dashboardPeople || [];
            const biPeople = people.filter(p => p.role === "BI").map(p => p.name);
            const wrap = document.getElementById("dashboard-alerts-tbody-wrap");
            if (wrap) {
                wrap.innerHTML = renderDashboardAlertsTable(actions, biPeople, person);
                bindDashboardAlertsRowControls();
            }
        });
    });
    bindDashboardAlertsRowControls();

    // Scroll-to anchors
    document.querySelectorAll(".stat-card-clickable[data-scroll-to]").forEach(card => {
        card.addEventListener("click", () => {
            const target = document.getElementById(card.dataset.scrollTo);
            if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
        });
    });
}

function _waitForDataTable(id, timeoutMs = 2000) {
    // Poll until the tbody for this table is in the DOM with at least one
    // clickable row AND window._dt[id]._displayRows is populated. Both
    // conditions need to hold for showReportDetail/showSourceDetail to
    // find their anchor row.
    return new Promise(resolve => {
        const start = Date.now();
        const check = () => {
            const rows = document.querySelectorAll(`#${id} tbody tr[data-clickable]`);
            const dt = window._dt && window._dt[id];
            if (rows.length > 0 && dt && dt._displayRows && dt._displayRows.length > 0) {
                resolve(true);
                return;
            }
            if (Date.now() - start > timeoutMs) {
                resolve(false);
                return;
            }
            requestAnimationFrame(check);
        };
        check();
    });
}

function _waitForElement(selector, timeoutMs = 2000) {
    return new Promise(resolve => {
        const start = Date.now();
        const check = () => {
            const el = document.querySelector(selector);
            if (el) { resolve(el); return; }
            if (Date.now() - start > timeoutMs) { resolve(null); return; }
            requestAnimationFrame(check);
        };
        check();
    });
}

function bindDashboardAlertsRowControls() {
    bindQueryDiffButtons(document);
    document.querySelectorAll(".fix-first-focus-owner").forEach(btn => {
        btn.addEventListener("click", (e) => {
            e.stopPropagation();
            const actionId = btn.dataset.actionId;
            if (!actionId) return;
            let row = document.querySelector(`.alerts-row[data-action-id="${actionId}"]`);
            if (!row) {
                const actions = window._dashboardActions || [];
                const people = window._dashboardPeople || [];
                const biPeople = people.filter(p => p.role === "BI").map(p => p.name);
                const wrap = document.getElementById("dashboard-alerts-tbody-wrap");
                if (wrap) {
                    wrap.innerHTML = renderDashboardAlertsTable(actions, biPeople, "all");
                    document.querySelectorAll(".alerts-chip").forEach(chip => chip.classList.toggle("active", chip.dataset.filterPerson === "all"));
                    bindDashboardAlertsRowControls();
                    row = document.querySelector(`.alerts-row[data-action-id="${actionId}"]`);
                }
            }
            if (!row) return;
            row.scrollIntoView({ behavior: "smooth", block: "center" });
            const ownerSelect = row.querySelector(".dashboard-action-owner-select");
            if (ownerSelect) {
                ownerSelect.focus();
                ownerSelect.classList.add("focus-pulse");
                setTimeout(() => ownerSelect.classList.remove("focus-pulse"), 1200);
            }
        });
    });

    // Explicit report button - navigate to reports page and open detail.
    document.querySelectorAll(".alerts-go-report").forEach(el => {
        el.addEventListener("click", async (e) => {
            e.stopPropagation();
            const rid = parseInt(el.dataset.reportId);
            if (!rid) return;
            await navigate("reports");
            await _waitForDataTable("dt-reports");
            let report;
            try {
                const all = await api("/api/reports");
                report = all.find(r => r.id === rid);
            } catch (_) {
                report = (window._dashboardReports || []).find(r => r.id === rid);
            }
            if (!report) return;
            await showReportDetail(report);
            const expanded = await _waitForElement(`.report-expand-row[data-report-id="${rid}"]`, 3000);
            if (expanded) expanded.scrollIntoView({ behavior: "smooth", block: "start" });
        });
    });

    // Clickable source cell - navigate to sources page and open detail
    document.querySelectorAll(".alerts-source-link").forEach(el => {
        el.addEventListener("click", async (e) => {
            e.stopPropagation();
            const sid = parseInt(el.dataset.sourceId);
            if (!sid) return;
            await navigate("sources");
            await _waitForDataTable("dt-sources");
            let src;
            try {
                src = await api(`/api/sources/${sid}`);
            } catch (_) {
                src = (window._dashboardSources || []).find(s => s.id === sid);
            }
            if (!src) return;
            await showSourceDetail(src);
            const panel = await _waitForElement("#source-detail", 3000);
            if (panel) panel.scrollIntoView({ behavior: "smooth", block: "start" });
        });
    });

    // Expand button opens the alert's deterministic overview and lazily loads
    // exact run occurrences for the read-only Analysis area.
    document.querySelectorAll(".alerts-expand-btn").forEach(btn => {
        btn.addEventListener("click", (e) => {
            e.stopPropagation();
            const actionId = btn.dataset.actionId;
            const expandRow = document.querySelector(`.alerts-expand-row[data-action-id="${actionId}"]`);
            if (!expandRow) return;
            const isOpen = expandRow.style.display !== "none";
            expandRow.style.display = isOpen ? "none" : "";
            btn.classList.toggle("expanded", !isOpen);
            btn.setAttribute("aria-expanded", isOpen ? "false" : "true");
            if (!isOpen) _loadAlertOccurrences(Number(actionId), expandRow);
        });
    });

    // Source links inside the expanded section (schedule_mismatch sources)
    document.querySelectorAll(".alerts-detail-source").forEach(el => {
        el.addEventListener("click", async (e) => {
            e.stopPropagation();
            const sid = parseInt(el.dataset.sourceId);
            if (!sid) return;
            await navigate("sources");
            await _waitForDataTable("dt-sources");
            let src;
            try { src = await api(`/api/sources/${sid}`); } catch (_) {}
            if (!src) return;
            await showSourceDetail(src);
            const panel = await _waitForElement("#source-detail", 3000);
            if (panel) panel.scrollIntoView({ behavior: "smooth", block: "start" });
        });
    });

    document.querySelectorAll(".alerts-notify-sla").forEach(btn => {
        btn.addEventListener("click", (e) => {
            e.stopPropagation();
            _openNotifySlaModal(btn.dataset.actionId);
        });
    });

    // Owner assignment selects
    document.querySelectorAll(".dashboard-action-owner-select").forEach(sel => {
        sel.addEventListener("change", async () => {
            const actionId = sel.dataset.actionId;
            const newOwner = sel.value || null;
            try {
                await apiPatch(`/api/actions/${actionId}`, { assigned_to: newOwner });
                if (window._dashboardActions) {
                    const a = window._dashboardActions.find(x => x.id == actionId);
                    if (a) a.assigned_to = newOwner;
                }
                _refreshDashboardAlertChipCounts();
                toast(`Alert assigned to ${newOwner || "unassigned"}`);
            } catch (err) {
                toast("Failed to assign: " + err.message);
            }
        });
    });
}

function _refreshDashboardAlertChipCounts() {
    const actions = window._dashboardActions || [];
    const people = window._dashboardPeople || [];
    const biPeople = people.filter(p => p.role === "BI").map(p => p.name);
    const open = actions.filter(a => a.status !== "resolved" && a.status !== "expected");
    const unassigned = open.filter(a => !a.assigned_to).length;
    const counts = {};
    biPeople.forEach(p => counts[p] = 0);
    open.forEach(a => {
        if (a.assigned_to && counts[a.assigned_to] !== undefined) counts[a.assigned_to]++;
    });
    document.querySelectorAll(".alerts-chip").forEach(chip => {
        const person = chip.dataset.filterPerson;
        const countEl = chip.querySelector(".alerts-chip-count");
        if (!countEl) return;
        if (person === "all") countEl.textContent = open.length;
        else if (person === "__unassigned__") countEl.textContent = unassigned;
        else countEl.textContent = counts[person] || 0;
    });
}

function drawHealthTrendChart() {
    const canvas = document.getElementById("health-trend-canvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    ctx.scale(dpr, dpr);
    const W = rect.width, H = rect.height;
    const isDarkMode = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim().startsWith('#1');
    const gridColor = isDarkMode ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.06)";
    const labelColor = isDarkMode ? "rgba(255,255,255,0.45)" : "rgba(0,0,0,0.35)";

    const trend = window._healthTrend || [];
    if (trend.length === 0) return;

    const padL = 30, padR = 10, padT = 10, padB = 24;
    const chartW = W - padL - padR;
    const chartH = H - padT - padB;

    // Compute max total (stacked)
    const maxVal = Math.max(...trend.map(t => (t.healthy || 0) + (t.degraded || 0) + (t.unknown || 0)), 1);

    // Grid lines
    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 1;
    const gridSteps = Math.min(maxVal, 4);
    for (let i = 0; i <= gridSteps; i++) {
        const y = padT + chartH - (i / gridSteps) * chartH;
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
        ctx.fillStyle = labelColor;
        ctx.font = "10px 'DM Sans', sans-serif";
        ctx.textAlign = "right";
        ctx.fillText(Math.round(i / gridSteps * maxVal), padL - 4, y + 3);
    }

    // Helper to get x position for index
    const xAt = (i) => trend.length === 1 ? padL + chartW / 2 : padL + (i / (trend.length - 1)) * chartW;
    const yAt = (val) => padT + chartH - (val / maxVal) * chartH;

    // Build stacked y-values per point
    const series = trend.map(t => ({
        degraded: (t.degraded || 0) + (t.at_risk || 0),
        unknown: t.unknown || 0,
        healthy: t.healthy || 0,
    }));

    const colors = {
        healthy: { fill: "rgba(22, 128, 61, 0.12)", stroke: "#15803d" },
        degraded: { fill: "rgba(185, 28, 28, 0.12)", stroke: "#b91c1c" },
        unknown: { fill: "rgba(100, 116, 139, 0.12)", stroke: "#64748b" },
    };

    // Degraded area (bottom)
    ctx.beginPath();
    for (let i = 0; i < trend.length; i++) {
        const x = xAt(i);
        const y = yAt(series[i].degraded);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.lineTo(xAt(trend.length - 1), padT + chartH);
    ctx.lineTo(padL, padT + chartH);
    ctx.closePath();
    ctx.fillStyle = colors.degraded.fill;
    ctx.fill();

    // Unknown area (middle)
    ctx.beginPath();
    for (let i = 0; i < trend.length; i++) {
        const x = xAt(i);
        const total = series[i].degraded + series[i].unknown;
        const y = yAt(total);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    for (let i = trend.length - 1; i >= 0; i--) {
        ctx.lineTo(xAt(i), yAt(series[i].degraded));
    }
    ctx.closePath();
    ctx.fillStyle = colors.unknown.fill;
    ctx.fill();

    // Healthy area (top)
    ctx.beginPath();
    for (let i = 0; i < trend.length; i++) {
        const x = xAt(i);
        const total = series[i].degraded + series[i].unknown + series[i].healthy;
        const y = yAt(total);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    for (let i = trend.length - 1; i >= 0; i--) {
        ctx.lineTo(xAt(i), yAt(series[i].degraded + series[i].unknown));
    }
    ctx.closePath();
    ctx.fillStyle = colors.healthy.fill;
    ctx.fill();

    // Draw lines for each series
    function drawLine(getY, color) {
        ctx.beginPath();
        for (let i = 0; i < trend.length; i++) {
            const x = xAt(i);
            const y = yAt(getY(i));
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.stroke();
    }
    drawLine(i => series[i].degraded + series[i].unknown + series[i].healthy, colors.healthy.stroke);
    drawLine(i => series[i].degraded + series[i].unknown, colors.unknown.stroke);
    drawLine(i => series[i].degraded, colors.degraded.stroke);

    // X-axis labels (every 7 days)
    ctx.fillStyle = labelColor;
    ctx.font = "9px 'DM Sans', sans-serif";
    ctx.textAlign = "center";
    trend.forEach((t, i) => {
        if (i % 7 === 0 || i === trend.length - 1) {
            const x = xAt(i);
            const parts = t.day.split("-");
            ctx.fillText(`${parts[2]}/${parts[1]}`, x, H - 4);
        }
    });

    // Legend
    ctx.font = "9px 'DM Sans', sans-serif";
    const legendX = padL + 4;
    const legendY = padT + 10;
    [
        { color: colors.healthy.stroke, label: "Healthy" },
        { color: colors.degraded.stroke, label: "Degraded" },
        { color: colors.unknown.stroke, label: "Unknown" },
    ].forEach((item, idx) => {
        const x = legendX + idx * 78;
        ctx.fillStyle = item.color;
        ctx.fillRect(x, legendY - 6, 8, 8);
        ctx.fillStyle = labelColor;
        ctx.textAlign = "left";
        ctx.fillText(item.label, x + 11, legendY + 1);
    });

    // Store chart geometry for tooltip
    window._healthChartGeom = { padL, padR, padT, padB, chartW, chartH, trend, series, xAt, yAt, maxVal, canvasRect: rect };

    // Tooltip handler: remove previous listeners to avoid accumulation
    canvas.removeEventListener("mousemove", _healthChartMouseMove);
    canvas.removeEventListener("mouseleave", _healthChartMouseLeave);
    canvas.addEventListener("mousemove", _healthChartMouseMove);
    canvas.addEventListener("mouseleave", _healthChartMouseLeave);
}

function _healthChartMouseLeave() {
    const tip = document.getElementById("health-trend-tooltip");
    if (tip) tip.style.display = "none";
}

function _healthChartMouseMove(e) {
    const g = window._healthChartGeom;
    if (!g) return;
    const tip = document.getElementById("health-trend-tooltip");
    if (!tip) return;

    const rect = e.target.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;

    // Find nearest data point index
    if (mouseX < g.padL || mouseX > g.padL + g.chartW) { tip.style.display = "none"; return; }
    const ratio = (mouseX - g.padL) / g.chartW;
    const idx = Math.round(ratio * (g.trend.length - 1));
    if (idx < 0 || idx >= g.trend.length) { tip.style.display = "none"; return; }

    const t = g.trend[idx];
    const s = g.series[idx];
    const total = s.healthy + s.degraded + s.unknown;
    const parts = t.day.split("-");
    const dayLabel = `${parts[2]}/${parts[1]}/${parts[0]}`;

    tip.innerHTML = `<div style="font-weight:600;margin-bottom:3px">${dayLabel}</div>
        <div><span style="color:#15803d">&#9679;</span> Healthy: ${s.healthy}</div>
        <div><span style="color:#b91c1c">&#9679;</span> Degraded: ${s.degraded}</div>
        <div><span style="color:#64748b">&#9679;</span> Unknown: ${s.unknown}</div>
        <div style="border-top:1px solid rgba(255,255,255,0.15);margin-top:3px;padding-top:3px;color:var(--text-dim)">Total: ${total}</div>`;
    tip.style.display = "block";

    // Position tooltip near cursor
    const tipX = Math.min(mouseX + 12, rect.width - 140);
    const tipY = Math.max(mouseY - 70, 0);
    tip.style.left = tipX + "px";
    tip.style.top = tipY + "px";

    // Draw vertical guideline
    const canvas = e.target;
    const ctx = canvas.getContext("2d");
    // Redraw chart then overlay guideline
}

async function renderDashboardAlerts() {
    const alerts = await api("/api/alerts?active_only=true");
    const container = $("#alerts-preview");
    if (!container) return;

    if (alerts.length === 0) {
        container.innerHTML = `<h2>Recent Alerts</h2><div class="empty-state">No active alerts</div>`;
        return;
    }

    container.innerHTML = `
        <h2>Recent Alerts</h2>
        <div class="alert-list">
            ${alerts.slice(0, 8).map(a => {
                const srcShort = a.source_name ? shortNameFromPath(a.source_name) : "";
                return `<div class="alert-item">
                    <div class="dot dot-red"></div>
                    <span>${srcShort ? `<strong>${esc(srcShort)}</strong>  - ` : ""}${esc(a.message)}</span>
                    <span style="margin-left:auto;color:var(--text-dim);font-size:0.72rem">${timeAgo(a.created_at)}</span>
                </div>`;
            }).join("")}
        </div>
    `;
}

async function renderSources() {
    const showArchived = _isShowingArchived("sources");
    const [sources, options, ownerSuggestions] = await Promise.all([
        api("/api/sources" + (showArchived ? "?include_archived=true" : "")),
        api("/api/create/options"),
        api("/api/sources/owner-suggestions"),
    ]);
    const people = options.people || [];

    sources.forEach(s => {
        const parsed = parseSourceName(s);
        s._shortName = parsed.shortName;
        s._folderSchema = parsed.folderSchema;
        s._fullLocation = parsed.fullLocation;
    });

    const cols = [
        { key: "type", label: "Type", width: COL_W.sm, render: s => typeBadge(s.type) },
        { key: "_shortName", label: "File / Table", width: COL_W.lg, render: s => `<strong>${esc(s._shortName)}</strong>`, sortVal: s => s._shortName || "" },
        { key: "_folderSchema", label: "Folder / Schema", width: COL_W.md, render: s => `<span style="color:var(--text-muted);font-size:0.75rem">${s._folderSchema || "-"}</span>`, sortVal: s => s._folderSchema || "" },
        { key: "status", label: "Status", width: COL_W.sm, render: s => {
            let b = statusBadge(s.status);
            if (sourceHasFreshnessRule(s)) b += ' <span style="font-size:0.65rem;color:var(--blue)" title="Freshness rule active">*</span>';
            return b;
        }, sortVal: s => ({ fresh: "0_healthy", stale: "1_degraded", outdated: "1_degraded", unknown: "2_unknown", no_connection: "2_no_connection", no_rule: "2_no_rule" })[s.status] ?? "3_" + s.status },
        { key: "last_updated", label: "Last Updated", width: COL_W.md, render: s => `<span style="color:var(--text-muted)" title="${s.last_updated || ''}">${s.last_updated ? timeAgo(s.last_updated) : "-"}</span>`, sortVal: s => s.last_updated || "" },
        { key: "row_count", label: "Rows", width: COL_W.sm, render: s => rowCountHtml(s.row_count), sortVal: s => s.row_count == null ? Number.MAX_SAFE_INTEGER : s.row_count, filterVal: s => s.row_count == null ? "unknown" : String(s.row_count) },
        { key: "freshness_rule_type", label: "Freshness", width: COL_W.md, render: s => {
            if (!sourceHasFreshnessRule(s)) {
                const conflict = s.freshness?.status === "conflict";
                return `<span style="color:${conflict ? 'var(--red)' : 'var(--yellow)'}" title="${esc(s.freshness?.origin || "No effective freshness rule")}">${esc(freshnessRuleLabel(s))}</span>`;
            }
            const unusual = Number(s.custom_fresh_days || 0) > 90;
            return `<span style="color:${unusual ? 'var(--yellow)' : 'var(--text-muted)'}"${unusual ? ' title="Unusually long threshold. Review whether this source is still active."' : ''}>${esc(freshnessRuleLabel(s))}${unusual ? ' - review' : ''}</span>`;
        }, sortVal: s => freshnessRuleLabel(s) },
        { key: "age_days", label: "Age (days)", width: COL_W.sm, render: s => {
            const d = daysOld(s.last_updated);
            if (d === null) return '<span style="color:var(--yellow)">no update</span>';
            if (!sourceHasFreshnessRule(s)) {
                return `<span style="color:var(--yellow);font-weight:600">${d}</span>`;
            }
            const color = s.status === "fresh" ? "var(--green)" : (s.status === "outdated" || s.status === "stale" || s.status === "error") ? "var(--red)" : "var(--yellow)";
            return `<span style="color:${color};font-weight:600">${d}</span>`;
        }, sortVal: s => daysOld(s.last_updated) ?? 9999 },
        { key: "report_count", label: "Reports", width: COL_W.sm, sortVal: s => s.report_count || 0 },
        { key: "views_30d", label: "Views last 30d", width: COL_W.sm, render: s => {
            if (!s.views_30d) return '<span style="color:var(--text-dim)">-</span>';
            const title = s.unique_users_30d ? `${s.views_30d} views by ${s.unique_users_30d} user${s.unique_users_30d !== 1 ? 's' : ''}` : `${s.views_30d} views`;
            return `<span style="cursor:help" title="${title}">${fmtInt(s.views_30d)}</span>`;
        }, sortVal: s => s.views_30d || 0 },
        { key: "owner", label: "Owner", width: COL_W.md, render: s => {
            const knownOwner = people.some(p => p.name === s.owner);
            const currentOption = s.owner && !knownOwner
                ? `<option value="${esc(s.owner)}" selected>${esc(s.owner)} (not in Users)</option>`
                : "";
            const opts = people.map(p => `<option value="${esc(p.name)}"${s.owner === p.name ? ' selected' : ''}>${esc(p.name)} (${esc(p.role)})</option>`).join("");
            return `<select class="freq-select-inline source-owner-select" data-source-id="${s.id}" aria-label="Owner for ${esc(s._shortName)}"><option value="">--</option>${currentOption}${opts}</select>`;
        }, sortVal: s => s.owner || "" },
        _archiveColDef("source"),
    ];

    const active = sources.filter(s => !s.archived);
    const healthy = active.filter(s => s.status === "fresh").length;
    const degradedCount = active.filter(s => s.status === "outdated" || s.status === "stale").length;

    const excelCount = sources.filter(s => !s.archived && (s.type === "excel" || s.type === "csv")).length;
    const pgCount = sources.filter(s => !s.archived && s.type === "postgresql").length;
    const unhealthyCount = degradedCount;
    const missingOwnerCount = active.filter(s => !String(s.owner || "").trim()).length;
    const inheritedRuleCount = active.filter(s => s.freshness_mode === "inherit").length;
    const unusualRuleCount = active.filter(s => Number(s.custom_fresh_days || 0) > 90).length;
    const ownershipRows = ownerSuggestions.map(item => {
        const evidence = item.candidates.length
            ? item.candidates.map(candidate => `${candidate.owner}: ${candidate.report_count}`).join(", ")
            : "No linked report has an owner";
        const result = item.state === "suggested"
            ? `<strong>${esc(item.owner)}</strong> <span class="badge badge-green">${Math.round(item.confidence * 100)}%</span>`
            : item.state === "tie"
                ? '<span class="badge badge-yellow">Tie - review</span>'
                : '<span class="badge badge-muted">No evidence</span>';
        return `<tr><td>${esc(shortNameFromPath(item.source_name))}</td><td>${result}</td><td>${esc(evidence)}</td></tr>`;
    }).join("");

    return `
        <div class="sources-wide-section">
            <div class="page-header">
                <h1>Sources</h1>
                <span class="subtitle">${active.length} data sources tracked - ${healthy} healthy, ${degradedCount} degraded${unusualRuleCount ? `, ${unusualRuleCount} long rule${unusualRuleCount === 1 ? "" : "s"} to review` : ""}</span>
                ${_archiveToggleHtml("sources")}
                <button class="btn-export" onclick="exportTableCSV('dt-sources','sources.csv')">Export CSV</button>
            </div>
            <div class="source-toolbar">
                <div class="source-filters">
                    <button class="btn-sm source-filter-btn" data-filter="all">All (${active.length})</button>
                    <button class="btn-sm btn-outline source-filter-btn" data-filter="excel">Excel/CSV (${excelCount})</button>
                    <button class="btn-sm btn-outline source-filter-btn" data-filter="postgresql">PostgreSQL (${pgCount})</button>
                    <button class="btn-sm btn-outline source-filter-btn" data-filter="unhealthy">Not Healthy (${unhealthyCount})</button>
                </div>
                <div class="source-bulk-actions" aria-label="Fill missing source information">
                    <button class="btn-sm btn-outline" id="btn-auto-source-owners" ${missingOwnerCount ? "" : "disabled"} title="Assign each unowned source to the most common owner among its linked reports. Ties are skipped.">Fill missing owners (${missingOwnerCount})</button>
                    <button class="btn-sm btn-outline" id="btn-review-source-owners" ${ownerSuggestions.length ? "" : "disabled"}>Review owner evidence (${ownerSuggestions.length})</button>
                    <button class="btn-sm btn-outline" id="btn-auto-source-freshness" ${inheritedRuleCount ? "" : "disabled"} title="Repair managed freshness mappings without changing manual or disabled sources.">Reconcile inherited freshness (${inheritedRuleCount})</button>
                </div>
            </div>
            <section class="source-owner-review" id="source-owner-review" hidden>
                <div class="source-owner-review-head"><div><h2>Owner evidence</h2><p>Suggestions use only active linked reports with assigned report owners. Ties and missing evidence are never auto-assigned.</p></div><button class="btn-sm btn-outline" id="btn-close-owner-review">Close</button></div>
                <div class="table-scroll"><table class="mini-table"><thead><tr><th>Source</th><th>Suggested owner</th><th>Linked report evidence</th></tr></thead><tbody>${ownershipRows}</tbody></table></div>
            </section>
            ${dataTable("dt-sources", cols, sources, { onRowClick: showSourceDetail })}
        </div>
    `;
}

function bindSourcesPage() {
    const reviewPanel = document.getElementById("source-owner-review");
    document.getElementById("btn-review-source-owners")?.addEventListener("click", () => {
        reviewPanel.hidden = false;
        reviewPanel.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
    document.getElementById("btn-close-owner-review")?.addEventListener("click", () => { reviewPanel.hidden = true; });
    // Source filter buttons
    document.querySelectorAll(".source-filter-btn").forEach(btn => {
        btn.addEventListener("click", () => {
            const filter = btn.dataset.filter;
            const dt = window._dt["dt-sources"];
            if (!dt) return;

            // Reset all column filters
            for (const k in dt.filters) dt.filters[k] = "";
            // Clear all filter inputs
            document.querySelectorAll('tr.filter-row input[data-dt="dt-sources"]').forEach(inp => { inp.value = ""; });

            if (filter === "excel") {
                dt.filters["type"] = "excel|csv";
            } else if (filter === "postgresql") {
                dt.filters["type"] = "postgresql";
            } else if (filter === "unhealthy") {
                dt.filters["status"] = "outdated|degraded|unknown";
            }
            // else "all" - no filter

            // Sync filter inputs with applied filter
            for (const [col, val] of Object.entries(dt.filters)) {
                if (!val) continue;
                const inp = document.querySelector(`tr.filter-row input[data-dt="dt-sources"][data-fcol="${col}"]`);
                if (inp) inp.value = val;
            }

            // Update button styles
            document.querySelectorAll(".source-filter-btn").forEach(b => {
                b.classList.toggle("btn-outline", b !== btn);
            });

            _saveDTState("dt-sources");
            _refreshDT("dt-sources");
        });
    });

    // Delegate owner edits to the table so sorting and filtering cannot remove
    // the handler when the table body is rebuilt.
    const sourcesTable = document.getElementById("dt-sources");
    if (sourcesTable) {
        sourcesTable.addEventListener("focusin", (e) => {
            const sel = e.target.closest(".source-owner-select");
            if (sel) sel.dataset.previousValue = sel.value;
        });
        sourcesTable.addEventListener("change", async (e) => {
            const sel = e.target.closest(".source-owner-select");
            if (!sel) return;
            const sourceId = Number(sel.dataset.sourceId);
            const previousValue = sel.dataset.previousValue || "";
            sel.disabled = true;
            try {
                const updated = await apiPatch(`/api/sources/${sourceId}`, { owner: sel.value || null });
                const source = window._dt?.["dt-sources"]?.rows.find(item => item.id === sourceId);
                if (source) source.owner = updated.owner;
                sel.dataset.previousValue = updated.owner || "";
                toast("Owner updated");
            } catch (err) {
                sel.value = previousValue;
                toast("Owner was not saved: " + err.message);
            } finally {
                sel.disabled = false;
            }
        });
    }

    const autoOwnerBtn = document.getElementById("btn-auto-source-owners");
    if (autoOwnerBtn) {
        autoOwnerBtn.addEventListener("click", async () => {
            const original = autoOwnerBtn.textContent;
            autoOwnerBtn.disabled = true;
            autoOwnerBtn.textContent = "Filling owners...";
            try {
                const result = await apiPost("/api/sources/auto-assign-owners");
                const skipped = result.skipped_ties + result.skipped_no_report_owner;
                toast(`Assigned ${result.assigned} source owner${result.assigned === 1 ? "" : "s"}${skipped ? `; skipped ${skipped}` : ""}`);
                await navigate("sources");
            } catch (err) {
                autoOwnerBtn.disabled = false;
                autoOwnerBtn.textContent = original;
                toast("Owners were not filled: " + err.message);
            }
        });
    }

    const autoFreshnessBtn = document.getElementById("btn-auto-source-freshness");
    if (autoFreshnessBtn) {
        autoFreshnessBtn.addEventListener("click", async () => {
            const original = autoFreshnessBtn.textContent;
            autoFreshnessBtn.disabled = true;
            autoFreshnessBtn.textContent = "Reconciling...";
            try {
                const result = await apiPost("/api/sources/auto-set-freshness-rules");
                toast(`Reconciled ${result.reconciled} sources; changed ${result.changed}; conflicts ${result.conflicted}`);
                await navigate("sources");
            } catch (err) {
                autoFreshnessBtn.disabled = false;
                autoFreshnessBtn.textContent = original;
                toast("Freshness rules were not reconciled: " + err.message);
            }
        });
    }
    // Click-to-copy on full location paths
    document.querySelectorAll(".cell-copyable").forEach(el => {
        el.addEventListener("click", (e) => {
            e.stopPropagation();
            const path = el.dataset.copy;
            if (!path || path === "-") return;
            navigator.clipboard.writeText(path).then(() => {
                toast("Path copied to clipboard");
            }).catch(() => {
                toast("Failed to copy path");
            });
        });
    });
    _bindArchiveButtons(() => navigate("sources"));
}

function _freqDetailOpts(type, selected) {
    const days = ["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"];
    const monthDays = [...Array.from({length: 31}, (_, i) => String(i + 1)), "First working day", "Last working day"];
    let items = [];
    if (type === "Weekly") items = days;
    else if (type === "Monthly") items = monthDays;
    else return '<option value="">--</option>';
    return items.map(d => `<option value="${d}"${d === selected ? " selected" : ""}>${d}</option>`).join("");
}

function _reportDocPct(reportId, docMap) {
    const doc = docMap.get(reportId);
    if (!doc) return 0;
    const fields = [doc.business_purpose, doc.business_audience, doc.technical_transformations];
    return Math.round((fields.filter(field => field && field.trim()).length / fields.length) * 100);
}

function _compactPbiSchedule(value) {
    if (!value) return "-";
    let text = String(value).trim();
    try {
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) text = parsed.join(", ");
        else if (parsed && typeof parsed === "object") {
            const days = parsed.days || parsed.weekdays || parsed.schedule_days || [];
            const time = parsed.time || parsed.refresh_time || "";
            text = `${Array.isArray(days) ? days.join(", ") : days}${time ? ` at ${time}` : ""}`;
        }
    } catch (_) {}
    return text
        .replace(/Monday,?\s*Tuesday,?\s*Wednesday,?\s*Thursday,?\s*Friday,?\s*Saturday,?\s*Sunday/gi, "Daily")
        .replace(/Monday,?\s*Tuesday,?\s*Wednesday,?\s*Thursday,?\s*Friday/gi, "Weekdays")
        .replace(/\bat\s+/i, "@ ");
}

async function renderReports() {
    const showArchived = _isShowingArchived("reports");
    const [reports, edges, sources, options, allDocs] = await Promise.all([
        api("/api/reports" + (showArchived ? "?include_archived=true" : "")),
        api("/api/lineage"),
        api("/api/sources"),
        api("/api/create/options"),
        api("/api/documentation").catch(() => []),
    ]);
    const people = options.people || [];

    // Build report_id -> doc map for Doc % column
    const docMap = new Map();
    allDocs.forEach(d => { if (d.report_id) docMap.set(d.report_id, d); });
    window._reportPageDocs = docMap;

    const cols = [
        { key: "name", label: "Report", width: COL_W.lg, render: r => {
            const link = r.kind === "html" ? r.site_url : r.powerbi_url;
            const name = link
                ? `<strong><a href="${esc(link)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()" style="color:inherit;text-decoration:none;border-bottom:1px dotted var(--text-dim)">${esc(r.name)}</a></strong>`
                : `<strong>${esc(r.name)}</strong>`;
            return r.kind === "html" ? `${name}<span class="badge badge-muted report-kind-badge" title="HTML report refreshed by Flow ${esc(r.refresh_flow_name || "(deleted)")}">HTML</span>` : name;
        } },
        { key: "status", label: "Data health", width: COL_W.sm, render: r => statusBadge(r.status), sortVal: r => ({ healthy: "0_healthy", degraded: "1_degraded" })[r.status] ?? "2_" + r.status },
        { key: "source_count", label: "Sources", width: COL_W.sm, sortVal: r => r.source_count || 0 },
        { key: "_doc_pct", label: "Doc %", width: COL_W.sm, filterable: false, render: r => {
            const pct = _reportDocPct(r.id, docMap);
            const cls = pct === 100 ? 'badge-green' : pct >= 50 ? 'badge-yellow' : 'badge-muted';
            return `<span class="badge ${cls}">${pct}%</span>`;
        }, sortVal: r => _reportDocPct(r.id, docMap) },
        { key: "_governance", label: "Governance", width: COL_W.md, render: r => {
            const gaps = [];
            if (!r.owner) gaps.push("report owner");
            if (!r.business_owner) gaps.push("business owner");
            if (_reportDocPct(r.id, docMap) < 100) gaps.push("documentation");
            return gaps.length
                ? `<span class="badge badge-yellow" title="Missing ${esc(gaps.join(', '))}">Needs ${gaps.length} item${gaps.length === 1 ? "" : "s"}</span>`
                : '<span class="badge badge-green">Complete</span>';
        }, sortVal: r => Number(!r.owner) + Number(!r.business_owner) + Number(_reportDocPct(r.id, docMap) < 100) },
        { key: "views_30d", label: "Views last 30d", width: COL_W.sm, render: r => {
            if (!r.views_30d) return '<span style="color:var(--text-dim)">-</span>';
            const title = r.unique_users_30d ? `${r.views_30d} views by ${r.unique_users_30d} user${r.unique_users_30d !== 1 ? 's' : ''}` : `${r.views_30d} views`;
            return `<span style="cursor:help" title="${title}">${fmtInt(r.views_30d)}</span>`;
        }, sortVal: r => r.views_30d || 0 },
        { key: "owner", label: "Report Owner", width: COL_W.md, render: r => {
            const biFirst = [...people].sort((a, b) => a.role === "BI" && b.role !== "BI" ? -1 : a.role !== "BI" && b.role === "BI" ? 1 : 0);
            const opts = biFirst.map(p => `<option value="${esc(p.name)}"${r.owner === p.name ? ' selected' : ''}>${esc(p.name)} (${esc(p.role)})</option>`).join("");
            return `<select class="freq-select-inline report-owner-select" data-report-id="${r.id}"><option value="">--</option>${opts}</select>`;
        }, sortVal: r => r.owner || "" },
        { key: "business_owner", label: "Business Owner", width: COL_W.md, render: r => {
            const bizFirst = [...people].sort((a, b) => a.role === "Business" && b.role !== "Business" ? -1 : a.role !== "Business" && b.role === "Business" ? 1 : 0);
            const opts = bizFirst.map(p => `<option value="${esc(p.name)}"${r.business_owner === p.name ? ' selected' : ''}>${esc(p.name)} (${esc(p.role)})</option>`).join("");
            return `<select class="freq-select-inline report-bo-select" data-report-id="${r.id}"><option value="">--</option>${opts}</select>`;
        }, sortVal: r => r.business_owner || "" },
        { key: "pbi_refresh_schedule", label: "Schedule", width: COL_W.md, render: r => r.kind === "html"
            ? `<span style="font-size:0.78rem" title="Schedule of Flow ${esc(r.refresh_flow_name || "(deleted)")}">${esc(r.frequency || "Manual")}</span>`
            : r.pbi_refresh_schedule ? `<span style="font-size:0.78rem" title="${esc(r.pbi_refresh_schedule)}">${esc(_compactPbiSchedule(r.pbi_refresh_schedule))}</span>` : '-',
          sortVal: r => r.kind === "html" ? (r.frequency || "") : (r.pbi_refresh_schedule || "") },
        { key: "pbi_last_refresh_at", label: "Last Refresh", width: COL_W.md, render: r => r.kind === "html"
            ? (r.last_refresh_at ? `<span title="${formatDate(r.last_refresh_at)} · ${esc(r.last_refresh_status || "")}">${timeAgo(r.last_refresh_at)}${r.last_refresh_status && r.last_refresh_status !== "succeeded" ? ` <span class="badge badge-red">${esc(r.last_refresh_status)}</span>` : ""}</span>` : '-')
            : r.pbi_last_refresh_at ? `<span title="${formatDate(r.pbi_last_refresh_at)}">${timeAgo(r.pbi_last_refresh_at)}</span>` : '-',
          sortVal: r => (r.kind === "html" ? r.last_refresh_at : r.pbi_last_refresh_at) || "" },
        { key: "_lineage", label: "Lineage", width: COL_W.xs, filterable: false, sortable: false, render: r =>
            `<button class="btn-table-link btn-lineage" data-lineage-report="${r.id}" title="View lineage diagram" onclick="event.stopPropagation()">View</button>` },
        _archiveColDef("report"),
    ];

    const active = reports.filter(r => !r.archived);
    const htmlCount = active.filter(r => r.kind === "html").length;
    const healthy = active.filter(r => r.status === "healthy").length;
    const atRisk = active.filter(r => r.status !== "healthy" && r.status !== "unknown").length;
    const overdue = active.filter(r => _isPbiOverdue(r)).length;
    const unknown = active.filter(r => r.status === "unknown").length;
    const governanceGaps = active.filter(r => !r.owner || !r.business_owner || _reportDocPct(r.id, docMap) < 100).length;
    window._incompleteReportDocCount = active.filter(r => _reportDocPct(r.id, docMap) < 100).length;

    // Store sources for inline expansion lookups
    window._reportPageSources = sources;

    return `
        <div class="reports-wide-section">
            <div class="page-header">
                <h1>Reports</h1>
                <span class="subtitle">${active.length - htmlCount} Power BI reports${htmlCount ? ` and ${htmlCount} HTML report${htmlCount === 1 ? "" : "s"}` : ""} - data: ${healthy} healthy, ${atRisk} need attention, ${unknown} unknown - governance: ${governanceGaps} incomplete${overdue ? ` - <span style="color:var(--red)">${overdue} overdue</span>` : ''}</span>
                ${_archiveToggleHtml("reports")}
                <button class="btn-outline" id="btn-pbi-sync" style="font-size:0.78rem">Sync PBI</button>
                <button class="btn-outline" id="btn-pbi-usage-sync" style="font-size:0.78rem">Sync Usage</button>
                <span class="info-tip-wrap"><span class="info-tip-icon">?</span><span class="info-tip-box">PBI Status checks if a report's last refresh matches its schedule cadence.<br><br><strong>Overdue thresholds</strong><br>Daily (7/week): 2 days<br>Business days (5/week): ~2.5 days<br>3x/week: ~3.5 days<br>2x/week: ~4.5 days<br>Weekly (1/week): 8 days<br><br>Overdue reports generate alerts automatically.</span></span>
                <button class="btn-outline" id="btn-generate-all-docs" style="font-size:0.78rem" ${window._incompleteReportDocCount ? "" : "disabled"}>Generate Missing Docs (${window._incompleteReportDocCount})</button>
                <button class="btn-export" onclick="exportTableCSV('dt-reports','reports.csv')">Export CSV</button>
            </div>

            ${dataTable("dt-reports", cols, reports, { onRowClick: showReportDetail })}
        </div>
    `;
}

function bindReportsPage() {
    // Delegate owner edits so sorting or filtering the table cannot detach the
    // controls while a user is working in a dropdown.
    const reportsTable = document.getElementById("dt-reports");
    if (reportsTable) {
        reportsTable.addEventListener("focusin", e => {
            const select = e.target.closest(".report-owner-select, .report-bo-select");
            if (select) select.dataset.previousValue = select.value;
        });
        reportsTable.addEventListener("click", e => {
            if (e.target.closest(".report-owner-select, .report-bo-select")) e.stopPropagation();
        });
        reportsTable.addEventListener("change", async e => {
            const select = e.target.closest(".report-owner-select, .report-bo-select");
            if (!select) return;
            e.stopPropagation();
            const reportId = Number(select.dataset.reportId);
            const field = select.classList.contains("report-bo-select") ? "business_owner" : "owner";
            const previousValue = select.dataset.previousValue || "";
            select.disabled = true;
            try {
                const updated = await apiPatch(`/api/reports/${reportId}`, { [field]: select.value || null });
                const report = window._dt?.["dt-reports"]?.rows.find(item => item.id === reportId);
                if (report) report[field] = updated[field];
                select.dataset.previousValue = updated[field] || "";
                toast(field === "business_owner" ? "Business owner updated" : "Report owner updated");
            } catch (err) {
                select.value = previousValue;
                toast("Owner was not saved: " + err.message);
            } finally {
                select.disabled = false;
            }
        });
    }
    // Lineage button: navigate to Lineage tab with report pre-selected
    document.querySelectorAll(".btn-lineage[data-lineage-report]").forEach(btn => {
        btn.addEventListener("click", async () => {
            const reportId = btn.dataset.lineageReport;
            await navigate("lineage");
            const sel = document.getElementById("lineage-report-select");
            if (sel) {
                sel.value = reportId;
                sel.dispatchEvent(new Event("change"));
            }
        });
    });
    _bindArchiveButtons(() => navigate("reports"));

    // Sync PBI button - launches PS1 in user's session, then polls for results
    const btnPbi = document.getElementById("btn-pbi-sync");
    if (btnPbi) {
        btnPbi.addEventListener("click", async () => {
            btnPbi.disabled = true;
            btnPbi.textContent = "Launching...";
            try {
                const result = await apiPost("/api/scanner/pbi-sync");
                if (result.status === "launched") {
                    toast(result.message || "PBI sync launched");
                    btnPbi.textContent = "Waiting for sync...";
                    // Poll until the PS1 script POSTs back (check updated_at on reports)
                    let attempts = 0;
                    const poll = setInterval(async () => {
                        attempts++;
                        if (attempts > 60) { // 2 minutes max
                            clearInterval(poll);
                            btnPbi.disabled = false;
                            btnPbi.textContent = "Sync PBI";
                            return;
                        }
                        try {
                            const reports = await api("/api/reports");
                            const hasPbi = reports.some(r => r.pbi_refresh_status);
                            if (hasPbi && attempts > 3) {
                                clearInterval(poll);
                                toast("PBI sync complete - refreshing reports");
                                btnPbi.disabled = false;
                                btnPbi.textContent = "Sync PBI";
                                navigate("reports");
                            }
                        } catch (_) {}
                    }, 2000);
                } else {
                    toast("PBI sync: " + (result.message || result.status));
                    btnPbi.disabled = false;
                    btnPbi.textContent = "Sync PBI";
                }
            } catch (err) {
                toast("PBI sync failed: " + err.message);
                btnPbi.disabled = false;
                btnPbi.textContent = "Sync PBI";
            }
        });
    }

    // Generate All Docs button
    const btnGenDocs = document.getElementById("btn-generate-all-docs");
    if (btnGenDocs) {
        btnGenDocs.addEventListener("click", async () => {
            if (!confirm(`Use AI to generate documentation for ${window._incompleteReportDocCount || 0} report${window._incompleteReportDocCount === 1 ? "" : "s"} with incomplete docs?\n\nExisting completed documentation is left unchanged. This may take a few minutes.`)) return;
            btnGenDocs.disabled = true;
            btnGenDocs.textContent = "Generating...";
            try {
                const result = await apiPost("/api/documentation/ai-suggest-all");
                const msg = `Done: ${result.generated} generated, ${result.skipped} skipped, ${result.failed} failed`;
                toast(msg);
                if (result.errors && result.errors.length > 0) {
                    console.warn("AI doc generation errors:", result.errors);
                }
                if (result.generated > 0) {
                    navigate("reports");
                }
            } catch (err) {
                toast("Generation failed: " + err.message);
            } finally {
                btnGenDocs.disabled = false;
                btnGenDocs.textContent = `Generate Missing Docs (${window._incompleteReportDocCount || 0})`;
            }
        });
    }

    // Sync Usage button
    const btnUsage = document.getElementById("btn-pbi-usage-sync");
    if (btnUsage) {
        btnUsage.addEventListener("click", async () => {
            btnUsage.disabled = true;
            btnUsage.textContent = "Launching...";
            try {
                const result = await apiPost("/api/scanner/pbi-usage-sync");
                if (result.status === "launched") {
                    toast(result.message || "Usage sync launched");
                    btnUsage.textContent = "Syncing...";
                    let attempts = 0;
                    const poll = setInterval(async () => {
                        attempts++;
                        if (attempts > 90) {
                            clearInterval(poll);
                            btnUsage.disabled = false;
                            btnUsage.textContent = "Sync Usage";
                            return;
                        }
                        try {
                            const days = await api("/api/scanner/pbi-usage-days");
                            if (days.length > 0 && attempts > 5) {
                                clearInterval(poll);
                                toast("Usage sync complete - refreshing");
                                btnUsage.disabled = false;
                                btnUsage.textContent = "Sync Usage";
                                navigate("reports");
                            }
                        } catch (_) {}
                    }, 2000);
                } else if (result.status === "completed" || result.status === "unchanged") {
                    toast(result.message || "Usage sync complete");
                    btnUsage.disabled = false;
                    btnUsage.textContent = "Sync Usage";
                    navigate("reports");
                } else {
                    toast("Usage sync: " + (result.message || result.status));
                    btnUsage.disabled = false;
                    btnUsage.textContent = "Sync Usage";
                }
            } catch (err) {
                toast("Usage sync failed: " + err.message);
                btnUsage.disabled = false;
                btnUsage.textContent = "Sync Usage";
            }
        });
    }
}

function _pbiDeviceFlowHtml(flow) {
    if (!flow) return "";
    if (flow.status === "pending") {
        return `
            <div style="border:1px solid var(--border);border-radius:6px;padding:0.75rem 0.9rem;margin:0.6rem 0">
                <div style="font-size:0.82rem;margin-bottom:0.45rem">Sign in from <strong>any device</strong> (your laptop or phone works - the server desktop is not needed):</div>
                <div style="display:flex;align-items:center;gap:0.75rem;flex-wrap:wrap">
                    <a href="${esc(flow.verification_uri || "https://microsoft.com/devicelogin")}" target="_blank" rel="noopener">${esc(flow.verification_uri || "https://microsoft.com/devicelogin")}</a>
                    <code style="font-size:1.05rem;letter-spacing:0.12em;padding:0.2rem 0.55rem;border:1px solid var(--border);border-radius:4px">${esc(flow.user_code || "")}</code>
                    <button class="btn-outline" style="font-size:0.72rem" onclick="navigator.clipboard && navigator.clipboard.writeText('${esc(flow.user_code || "")}')">Copy code</button>
                    <span id="pbi-flow-note" style="color:var(--text-dim);font-size:0.78rem">Waiting for the sign-in to complete...</span>
                </div>
            </div>`;
    }
    if (flow.status === "failed" || flow.status === "expired") {
        return `<div class="pbi-sync-warning">${esc(flow.message || "Sign-in did not complete.")}</div>`;
    }
    return "";
}

function _watchPbiDeviceFlow() {
    if (window._pbiFlowPoll) clearInterval(window._pbiFlowPoll);
    window._pbiFlowPoll = setInterval(async () => {
        const box = document.getElementById("pbi-connect-box");
        if (!box) { clearInterval(window._pbiFlowPoll); return; }
        try {
            const status = await api("/api/scanner/pbi-auth/status");
            const flow = status.device_flow;
            if (!flow || flow.status === "pending") return;
            clearInterval(window._pbiFlowPoll);
            if (flow.status === "completed") {
                toast(`Power BI connected as ${status.account || "saved account"} - syncs now run headless`);
            } else {
                toast(flow.message || "Power BI sign-in did not complete");
            }
            navigate("scanner");
        } catch (_) {}
    }, 4000);
}

async function renderScanner() {
    const [runs, probeRuns, pbiStatus, scannerJobs] = await Promise.all([
        api("/api/scanner/runs"),
        api("/api/scanner/probe/runs"),
        api("/api/scanner/pbi-sync/status").catch(() => null),
        api("/api/scanner/jobs").catch(() => []),
    ]);
    const lastRun = runs.length > 0 ? runs[0] : null;
    const lastProbe = probeRuns.length > 0 ? probeRuns[0] : null;
    const refreshStatus = pbiStatus?.refresh || {};
    const latestPbiSuccess = refreshStatus.latest_success;
    const latestPbiAttempt = refreshStatus.latest_attempt;
    const pbiFresh = refreshStatus.freshness?.fresh;
    const rdpGuard = pbiStatus?.rdp_guard;
    const pendingPbiSync = pbiStatus?.pending;
    const auth = pbiStatus?.auth || {};
    const authMode = pbiStatus?.auth_mode || "interactive";
    const isInteractiveMode = authMode === "interactive";
    const modeLabel = authMode === "service_principal" ? "Service principal"
        : authMode === "cached_account" ? "Saved Microsoft account (headless)"
        : "Interactive window (fallback)";
    const latestPbiAttemptMessage = latestPbiAttempt?.message || "";
    const pbiAttemptWarning = ["failed", "stopped", "pending"].includes(latestPbiAttempt?.status) && latestPbiAttemptMessage
        ? `<div class="pbi-sync-warning">${esc(latestPbiAttemptMessage)}</div>`
        : "";
    const pendingPbiWarning = pendingPbiSync
        ? `<div class="pbi-sync-warning">Pending Power BI sync: ${esc(pendingPbiSync.message || "waiting for an interactive desktop")}</div>`
        : "";
    const rdpGuardWarning = isInteractiveMode && rdpGuard && !rdpGuard.ready
        ? `<div class="pbi-sync-warning">${esc(rdpGuard.message || "RDP console guard is not ready.")}</div>`
        : "";
    const reconnectWarning = auth.reconnect_required
        ? `<div class="pbi-sync-warning">${esc(auth.message || "The saved Power BI sign-in expired - use Connect Power BI.")}</div>`
        : "";
    const connectHint = isInteractiveMode && !auth.connected
        ? `<div class="pbi-sync-warning">Syncs currently need a visible sign-in window on the server desktop. Click Connect Power BI once to switch to headless sync that also works while the PC is locked.</div>`
        : "";
    const pbiStatusBadge = !pbiStatus
        ? '<span class="badge badge-muted">Unknown</span>'
        : pbiFresh
            ? '<span class="badge badge-green">Fresh</span>'
            : '<span class="badge badge-red">Stale</span>';
    const authButtons = authMode === "service_principal" ? "" : `
        ${!auth.connected || auth.reconnect_required ? '<button id="btn-pbi-connect" class="btn-outline" style="font-size:0.78rem">Connect Power BI</button>' : ""}
        ${auth.connected ? '<button id="btn-pbi-disconnect" class="btn-outline" style="font-size:0.78rem">Disconnect account</button>' : ""}
    `;
    const pbiSyncMeta = pbiStatus ? `
        <div class="section pbi-sync-status">
            <h2>Power BI Sync</h2>
            <div class="pbi-sync-facts">
                <span>${pbiStatusBadge}</span>
                <span>Mode: <strong>${modeLabel}</strong></span>
                ${auth.connected ? `<span>Account: <strong>${esc(auth.account || "saved account")}</strong>${auth.reconnect_required ? ' <span class="badge badge-red">Reconnect needed</span>' : ""}</span>` : ""}
                <span>Last success: <strong>${latestPbiSuccess?.finished_at ? timeAgo(latestPbiSuccess.finished_at) : "never"}</strong></span>
                <span>Last attempt: <strong>${latestPbiAttempt?.status || "none"}</strong>${latestPbiAttempt?.started_at ? ` ${timeAgo(latestPbiAttempt.started_at)}` : ""}</span>
                ${pendingPbiSync ? `<span>Pending: <strong>Yes</strong>${pendingPbiSync.updated_at ? ` ${timeAgo(pendingPbiSync.updated_at)}` : ""}</span>` : ""}
                ${isInteractiveMode && rdpGuard ? `<span>RDP guard: <strong>${rdpGuard.ready ? "Ready" : "Not ready"}</strong></span>` : ""}
                ${authButtons}
            </div>
            <div id="pbi-connect-box">${_pbiDeviceFlowHtml(auth.device_flow)}</div>
            ${refreshStatus.freshness?.reason ? `<div class="pbi-sync-warning">${esc(refreshStatus.freshness.reason)}</div>` : ""}
            ${reconnectWarning}
            ${connectHint}
            ${pbiAttemptWarning}
            ${pendingPbiWarning}
            ${rdpGuardWarning}
        </div>
    ` : "";

    return `
        <div class="page-header">
            <h1>Scanner</h1>
            <span class="subtitle">Scan Power BI reports to detect sources and track changes</span>
        </div>

        <div style="display:flex;align-items:center;gap:0.75rem;margin-bottom:1.25rem">
            <button id="btn-scan">Run Scan Now</button>
            <button id="btn-probe" class="btn-outline">Probe Sources</button>
            <button id="btn-diagnose" class="btn-outline">Diagnose</button>
            <button id="btn-stop-pbi-sync" class="btn-outline btn-danger-outline">Stop Refresh Work</button>
            <span style="color:var(--text-dim);font-size:0.78rem">
                ${lastRun ? `Last scan: ${timeAgo(lastRun.started_at)} ${_scanRunStatusHtml(lastRun)}` : "No scans yet"}
                ${lastProbe ? ` · Last probe: ${timeAgo(lastProbe.started_at)}` : ""}
            </span>
        </div>

        <div id="diagnose-panel" style="display:none"></div>

        <div class="section scanner-work-section">
            <h2>Current Scanner Work <span class="scanner-live-label">Live</span></h2>
            <div id="scanner-work-status" data-active-count="${scannerJobs.filter(job => job.active).length}">
                ${_scannerJobsHtml(scannerJobs)}
            </div>
        </div>

        ${pbiSyncMeta}

        ${lastRun && lastRun.log ? `
            <div class="section">
                <h2 class="log-toggle" data-target="scan-log-body" style="cursor:pointer;user-select:none">Last Scan Log <span style="font-size:0.72rem;font-weight:400;color:var(--text-dim)"> - click to expand</span></h2>
                <div id="scan-log-body" class="scan-log" style="display:none">${lastRun.log}</div>
            </div>
        ` : ""}

        ${lastProbe && lastProbe.log ? `
            <div class="section">
                <h2 class="log-toggle" data-target="probe-log-body" style="cursor:pointer;user-select:none">Last Probe Log <span style="font-size:0.72rem;font-weight:400;color:var(--text-dim)"> - click to expand</span></h2>
                <div id="probe-log-body" class="scan-log" style="display:none">${lastProbe.log}</div>
            </div>
        ` : ""}

        <div class="section-grid">
            <div class="section">
                <h2>Scan History</h2>
                ${dataTable("dt-scans", [
                    { key: "started_at", label: "When", width: COL_W.md, render: r => `<span title="${formatDate(r.started_at)}">${timeAgo(r.started_at)}</span>`, sortVal: r => r.started_at || "" },
                    { key: "status", label: "Status", width: COL_W.sm, render: r => _scanRunStatusHtml(r) },
                    { key: "reports_scanned", label: "Reports", width: COL_W.sm, render: r => `${r.reports_scanned ?? "-"}`, sortVal: r => r.reports_scanned ?? 0 },
                    { key: "sources_found", label: "Sources", width: COL_W.sm, render: r => `${r.sources_found ?? "-"}`, sortVal: r => r.sources_found ?? 0 },
                    { key: "new_sources", label: "New", width: COL_W.sm, render: r => r.new_sources ? `<span style="color:var(--green)">+${r.new_sources}</span>` : '-', sortVal: r => r.new_sources ?? 0 },
                ], runs)}
            </div>
            <div class="section">
                <h2>Probe History</h2>
                ${probeRuns.length > 0 ? dataTable("dt-probes", [
                    { key: "started_at", label: "When", width: COL_W.md, render: r => `<span title="${formatDate(r.started_at)}">${timeAgo(r.started_at)}</span>`, sortVal: r => r.started_at || "" },
                    { key: "status", label: "Status", width: COL_W.sm, render: r => statusBadge(r.status) },
                    { key: "sources_probed", label: "Probed", width: COL_W.sm, render: r => `${r.sources_probed ?? "-"}` },
                    { key: "fresh", label: "Healthy", width: COL_W.sm, render: r => r.fresh ? `<span style="color:var(--green)">${r.fresh}</span>` : '-' },
                    { key: "_degraded", label: "Degraded", width: COL_W.sm, render: r => (r.stale || r.outdated) ? `<span style="color:var(--red)">${(r.stale || 0) + (r.outdated || 0)}</span>` : '-', sortVal: r => (r.stale || 0) + (r.outdated || 0) },
                    { key: "unknown", label: "Unknown", width: COL_W.sm, render: r => r.unknown ? `<span style="color:var(--text-muted)">${r.unknown}</span>` : '-' },
                    { key: "no_rule", label: "No rule", width: COL_W.sm, render: r => r.no_rule ? `<span style="color:var(--yellow)">${r.no_rule}</span>` : '-' },
                    { key: "_coverage", label: "Coverage", width: COL_W.sm, render: r => {
                        const accounted = (r.fresh || 0) + (r.stale || 0) + (r.outdated || 0) + (r.unknown || 0) + (r.no_rule || 0);
                        const complete = accounted === (r.sources_probed || 0);
                        return `<span class="badge ${complete ? 'badge-green' : 'badge-yellow'}" title="${complete ? 'Every probe result is accounted for' : 'This historical row predates complete status accounting'}">${accounted}/${r.sources_probed || 0}</span>`;
                    }, sortVal: r => (r.fresh || 0) + (r.stale || 0) + (r.outdated || 0) + (r.unknown || 0) + (r.no_rule || 0) },
                ], probeRuns) : '<div class="empty-state">No probes yet. Click "Probe Sources" to check freshness.</div>'}
            </div>
        </div>
    `;
}

function _scannerModuleState(run) {
    const status = String(run?.display_status || run?.status || "never").toLowerCase();
    const label = status === "completed_with_warnings" ? "warning" : status.replaceAll("_", " ");
    const icon = ["completed"].includes(status) ? "&#10003;"
        : ["failed", "stalled"].includes(status) ? "!"
        : ["running", "queued"].includes(status) ? "&#8635;"
        : ["completed_with_warnings", "skipped", "stopped"].includes(status) ? "&#9651;" : "&#8212;";
    const diagnostic = run?.details?.diagnostic || {};
    const tooltip = diagnostic.operator_summary || run?.summary || "";
    return `<span class="scanner-state scanner-state-${esc(status)}"${tooltip ? ` title="${esc(tooltip)}"` : ""}><span aria-hidden="true">${icon}</span>${esc(label)}</span>`;
}

function _scannerRunDuration(run) {
    if (!run?.started_at) return "—";
    const end = run.finished_at ? new Date(run.finished_at) : new Date();
    const milliseconds = Math.max(0, end - new Date(run.started_at));
    if (!Number.isFinite(milliseconds)) return "—";
    const seconds = Math.round(milliseconds / 1000);
    if (run.finished_at && milliseconds < 1000) return "<1s";
    if (run.finished_at && milliseconds === 1000) return "~1s";
    if (seconds < 60) return `${seconds}s`;
    const minutes = Math.floor(seconds / 60);
    return minutes < 60 ? `${minutes}m ${seconds % 60}s` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function _scannerCounts(details) {
    const labels = {
        reports_scanned: "reports", sources_found: "sources", new_sources: "new sources",
        changed_queries: "query changes", broken_refs: "broken refs", sources_probed: "probed",
        fresh: "healthy", stale: "stale", mvs_found: "materialized views",
        deps_created: "dependencies", schedules_found: "schedules", imported: "imported",
    };
    const values = [];
    Object.entries(labels).forEach(([key, label]) => {
        if (details && Number.isFinite(Number(details[key]))) values.push(`${Number(details[key])} ${label}`);
    });
    return values.slice(0, 4).join(" · ") || "No counts reported";
}

function _scannerRunDiagnostic(run) {
    const status = String(run?.display_status || run?.status || "");
    if (status === "stalled") return {
        health_impact: "error",
        reason_code: "module_stalled",
        operator_summary: "This module stopped reporting progress. Review the detailed run information or stop and rerun it.",
        remediation: [], facts: {},
    };
    const diagnostic = run?.details?.diagnostic;
    if (diagnostic && typeof diagnostic === "object") return diagnostic;
    return null;
}

function _scannerDiagnosticDetailsHtml(run) {
    const diagnostic = _scannerRunDiagnostic(run);
    if (!diagnostic && !run?.log) return "";
    const remediation = Array.isArray(diagnostic?.remediation) ? diagnostic.remediation.filter(Boolean) : [];
    const facts = diagnostic?.facts && typeof diagnostic.facts === "object"
        ? Object.entries(diagnostic.facts).filter(([, value]) => value !== null && value !== undefined) : [];
    return `<details class="scanner-module-log"><summary>Detailed run information</summary>
        ${diagnostic ? `<div class="scanner-diagnostic-detail"><strong>${esc(diagnostic.reason_code || "module_result")}</strong><p>${esc(diagnostic.operator_summary || "")}</p>
            ${remediation.length ? `<ul>${remediation.map(item => `<li>${esc(item)}</li>`).join("")}</ul>` : ""}
            ${facts.length ? `<dl>${facts.map(([key, value]) => `<div><dt>${esc(key.replaceAll("_", " "))}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl>` : ""}</div>` : ""}
        ${run?.log ? `<pre class="scan-log">${esc(run.log)}</pre>` : ""}</details>`;
}

function _scannerModuleHistoryHtml(runs) {
    if (!runs?.length) return '<div class="scanner-module-note">No module runs recorded.</div>';
    return runs.map(run => `<div class="scanner-module-history-row">
        <div>${_scannerModuleState(run)}<span title="${esc(formatDate(run.started_at))}">${esc(timeAgo(run.started_at))}</span><span>${esc(_scannerRunDuration(run))}</span></div>
        <p>${esc(_scannerRunDiagnostic(run)?.operator_summary || run.summary || "No summary reported.")}</p>
        ${_scannerDiagnosticDetailsHtml(run)}
    </div>`).join("");
}

function _scannerPbiControls(pbiStatus) {
    const auth = pbiStatus?.auth || {};
    const mode = pbiStatus?.auth_mode === "service_principal" ? "Service principal"
        : pbiStatus?.auth_mode === "cached_account" ? "Saved Microsoft account" : "Interactive fallback";
    if (!pbiStatus) return '<div class="scanner-module-note">Connection status unavailable.</div>';
    return `<div class="scanner-module-connection">
        <span>Connection: <strong>${esc(mode)}</strong></span>
        ${auth.connected ? `<span>${esc(auth.account || "Connected account")}</span>` : '<span>Not connected for headless runs</span>'}
        ${pbiStatus.auth_mode !== "service_principal" && (!auth.connected || auth.reconnect_required) ? '<button id="btn-pbi-connect" class="btn-sm btn-outline">Connect Power BI</button>' : ""}
        ${pbiStatus.auth_mode !== "service_principal" && auth.connected ? '<button id="btn-pbi-disconnect" class="btn-sm btn-outline">Disconnect</button>' : ""}
        <span id="pbi-connect-box">${_pbiDeviceFlowHtml(auth.device_flow)}</span>
    </div>`;
}

function _scannerModuleCard(module, laneBusy, pbiStatus) {
    const run = module.current_run || module.last_run;
    const details = run?.details || {};
    const status = String(run?.display_status || run?.status || "");
    const diagnostic = _scannerRunDiagnostic(run);
    const showSummary = !!run && !["completed", "running", "queued"].includes(status);
    const infoId = `scanner-info-${module.key}`;
    return `<article class="scanner-module-card scanner-module-${esc(run?.display_status || run?.status || "never")}">
        <div class="scanner-module-heading">
            <div><h2>${esc(module.label)}</h2>${_scannerModuleState(run)}</div>
            <span class="scanner-info-wrap">
                <button type="button" class="scanner-info-button" aria-label="About ${esc(module.label)}" aria-describedby="${infoId}">i</button>
                <span class="scanner-info-popover" role="tooltip" id="${infoId}"><strong>What it scans</strong>${esc(module.scans)}<strong>How it works</strong>${esc(module.description)}<strong>Prerequisites</strong>${esc(module.prerequisites)}</span>
            </span>
        </div>
        ${module.current_run ? `<div class="scanner-module-active">Running now · ${esc(module.current_run.trigger_source || "system")}</div>` : ""}
        <dl class="scanner-module-facts">
            <div><dt>Last completed</dt><dd>${run?.finished_at ? `<span title="${esc(formatDate(run.finished_at))}">${timeAgo(run.finished_at)}</span>` : "Never"}</dd></div>
            <div><dt>Duration</dt><dd>${_scannerRunDuration(run)}</dd></div>
            <div><dt>Trigger</dt><dd>${esc(run?.trigger_source || "—")}</dd></div>
        </dl>
        <div class="scanner-module-counts">${esc(_scannerCounts(details))}</div>
        ${showSummary ? `<div class="scanner-module-diagnostic scanner-module-impact-${esc(diagnostic?.health_impact || "none")}" role="status">${esc(diagnostic?.operator_summary || run.summary || "No result explanation was recorded.")}</div>` : ""}
        ${module.key === "power_bi_metadata" ? _scannerPbiControls(pbiStatus) : ""}
        ${_scannerDiagnosticDetailsHtml(run)}
        <details class="scanner-module-history" data-module-key="${esc(module.key)}"><summary>Recent runs</summary><div class="scanner-module-history-body">Open to load recent runs.</div></details>
        <div class="scanner-module-actions"><button type="button" class="btn-outline btn-run-module" data-module-key="${esc(module.key)}" ${laneBusy ? "disabled" : ""}>${module.current_run ? "Running…" : "Run module"}</button></div>
    </article>`;
}

function _scannerAccordion(id, label, content) {
    return `<section class="scanner-accordion section">
        <h2><button type="button" class="scanner-accordion-button" aria-expanded="false" aria-controls="${id}" id="${id}-button"><span>${esc(label)}</span><span aria-hidden="true" class="scanner-accordion-arrow">&#9662;</span></button></h2>
        <div id="${id}" role="region" aria-labelledby="${id}-button" hidden>${content}</div>
    </section>`;
}

async function renderScannerAdmin() {
    const [modulePayload, runs, probeRuns, pbiStatus, scannerJobs, schedule, notifications] = await Promise.all([
        api("/api/scanner/modules"), api("/api/scanner/runs"), api("/api/scanner/probe/runs"),
        api("/api/scanner/pbi-sync/status").catch(() => null), api("/api/scanner/jobs").catch(() => []),
        api("/api/system/refresh-schedule"), api("/api/scanner/notification-settings"),
    ]);
    const modules = modulePayload.modules || [];
    const activeJobs = scannerJobs.filter(job => job.active);
    const laneBusy = activeJobs.length > 0 || modules.some(module => module.current_run?.active);
    const terminalRuns = modules.map(module => module.last_run).filter(Boolean);
    const states = terminalRuns.map(run => String(run.display_status || run.status));
    const overall = states.some(value => ["failed", "stalled"].includes(value)) ? "failed"
        : states.some(value => !["completed"].includes(value)) || terminalRuns.length < modules.length ? "completed_with_warnings" : "completed";
    const lastRun = runs[0] || null;
    const scanHistory = runs.length ? dataTable("dt-scans", [
        { key: "started_at", label: "When", width: COL_W.md, render: r => `<span title="${formatDate(r.started_at)}">${timeAgo(r.started_at)}</span>` },
        { key: "status", label: "Status", width: COL_W.sm, render: r => _scanRunStatusHtml(r) },
        { key: "reports_scanned", label: "Reports", width: COL_W.sm },
        { key: "sources_found", label: "Sources", width: COL_W.sm },
        { key: "changed_queries", label: "Changes", width: COL_W.sm },
    ], runs) : '<div class="empty-state">No full scans have been recorded.</div>';
    const probeHistory = probeRuns.length ? dataTable("dt-probes", [
        { key: "started_at", label: "When", width: COL_W.md, render: r => `<span title="${formatDate(r.started_at)}">${timeAgo(r.started_at)}</span>` },
        { key: "status", label: "Status", width: COL_W.sm, render: r => statusBadge(r.status) },
        { key: "sources_probed", label: "Probed", width: COL_W.sm },
        { key: "fresh", label: "Healthy", width: COL_W.sm },
        { key: "stale", label: "Stale", width: COL_W.sm },
        { key: "unknown", label: "Unknown", width: COL_W.sm },
    ], probeRuns) : '<div class="empty-state">No source probes have been recorded.</div>';
    return `<div class="page-header"><h1>Scanner</h1><span class="subtitle">Run and monitor each metadata and governance module</span></div>
        <section class="scanner-admin-summary section">
            <div class="scanner-health"><span>Overall health</span>${_scannerModuleState({ status: overall })}</div>
            <div><span>Last full refresh</span><strong>${lastRun ? timeAgo(lastRun.started_at) : "Never"}</strong></div>
            <div><span>Next scheduled run</span><strong>${schedule.next_run_at ? esc(formatDate(schedule.next_run_at)) : "Pending scheduler"}</strong></div>
            <label><span>Daily refresh time</span><input type="time" id="overall-refresh-time" value="${esc(schedule.refresh_time || "08:15")}" step="60"></label>
            <div class="scanner-summary-actions"><button id="btn-save-refresh-schedule" class="btn-outline">Save schedule</button><button id="btn-scan" ${laneBusy ? "disabled" : ""}>Run full refresh</button></div>
        </section>
        <section class="scanner-notifications section"><div><h2>Failure notifications</h2><p>Send one consolidated email when a full refresh fails, or one email when a standalone module fails or stalls.</p></div><label><span>Recipient email addresses</span><textarea id="scanner-notification-recipients" rows="2" placeholder="name@example.com">${esc((notifications.recipients || []).join("\n"))}</textarea></label><div><button id="btn-save-scanner-notifications" class="btn-outline">Save recipients</button><button id="btn-test-scanner-notifications" class="btn-outline" ${(notifications.recipients || []).length ? "" : "disabled"}>Send test email</button></div></section>
        ${laneBusy ? `<section class="scanner-active-banner" aria-live="polite"><div><strong>Scanner work is active</strong><div id="scanner-work-status" data-active-count="${activeJobs.length}">${_scannerJobsHtml(scannerJobs)}</div></div><button id="btn-stop-pbi-sync" class="btn-outline btn-danger-outline">Stop refresh work</button></section>` : ""}
        <div class="scanner-module-grid">${modules.map(module => _scannerModuleCard(module, laneBusy, pbiStatus)).join("")}</div>
        ${_scannerAccordion("scanner-scan-history", "Scan history", scanHistory)}
        ${_scannerAccordion("scanner-probe-history", "Probe history", probeHistory)}`;
}

async function renderAlerts() {
    const [alerts, allPeople] = await Promise.all([
        api("/api/alerts?active_only=false"),
        api("/api/people"),
    ]);
    const owners = allPeople.filter(p => p.role === "BI").map(p => p.name);
    window._alertOwners = owners;

    const cols = [
        { key: "severity", label: "Severity", width: COL_W.sm, render: a => statusBadge(a.severity), sortVal: a => ({ critical: "0_critical", warning: "1_warning" })[a.severity] ?? "2_" + a.severity },
        { key: "message", label: "Message", width: COL_W.xl, render: a => {
            const srcShort = a.source_name ? shortNameFromPath(a.source_name) : "";
            return srcShort ? `<strong>${esc(srcShort)}</strong>  - ${esc(a.message)}` : esc(a.message);
        }},
        { key: "assigned_to", label: "Owner", width: COL_W.md, render: a => {
            const opts = (window._alertOwners || []).map(o =>
                `<option value="${o}"${a.assigned_to === o ? ' selected' : ''}>${o}</option>`
            ).join("");
            return `<select class="alert-owner-select" data-alert-id="${a.id}">
                <option value="">Unassigned</option>${opts}
            </select>`;
        }, sortVal: a => a.assigned_to || "zzz_unassigned" },
        { key: "created_at", label: "When", width: COL_W.md, render: a => `<span style="color:var(--text-muted)" title="${formatDate(a.created_at)}">${timeAgo(a.created_at)}</span>`, sortVal: a => a.created_at || "" },
        { key: "resolution_status", label: "Status", width: COL_W.lg, render: a => {
            const reasonHtml = a.resolution_reason ? `<div style="font-size:0.75rem;color:var(--text-muted);margin-top:0.2rem;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${a.resolution_reason.replace(/"/g, '&quot;')}">${a.resolution_reason}</div>` : "";
            if (a.resolution_status === "acknowledged") {
                return `<span class="badge badge-blue">acknowledged</span> <button class="btn-sm btn-outline btn-reopen-alert" data-alert-id="${a.id}">Reopen</button>${reasonHtml}`;
            }
            if (a.resolution_status === "resolved") {
                return `<span class="badge badge-green">resolved</span> <button class="btn-sm btn-outline btn-reopen-alert" data-alert-id="${a.id}">Reopen</button>${reasonHtml}`;
            }
            return `<button class="btn-sm btn-blue btn-resolve-alert" data-alert-id="${a.id}" data-action="acknowledged">Acknowledge</button> <button class="btn-sm btn-green btn-resolve-alert" data-alert-id="${a.id}" data-action="resolved">Resolve</button>`;
        }, sortVal: a => a.resolution_status ? "1_" + a.resolution_status : "0_active" },
    ];

    const active = alerts.filter(a => !a.resolution_status).length;
    const acked = alerts.filter(a => a.resolution_status === "acknowledged").length;
    const resolved = alerts.filter(a => a.resolution_status === "resolved").length;

    return { html: dataTable("dt-alerts", cols, alerts), active, acked, resolved, total: alerts.length };
}

function bindAlertsTab() {
    // Owner select dropdowns
    document.querySelectorAll(".alert-owner-select").forEach(sel => {
        sel.addEventListener("change", async (e) => {
            e.stopPropagation();
            const alertId = sel.dataset.alertId;
            const owner = sel.value || "";
            try {
                const url = owner
                    ? `/api/alerts/${alertId}/assign?owner=${encodeURIComponent(owner)}`
                    : `/api/alerts/${alertId}/assign`;
                await fetch(url, { method: "PATCH", headers: apiHeaders() });
                toast(owner ? `Assigned to ${owner}` : "Unassigned");
            } catch (err) {
                toast("Failed: " + err.message);
            }
        });
        sel.addEventListener("click", (e) => e.stopPropagation());
    });
    // Acknowledge / Resolve buttons
    document.querySelectorAll(".btn-resolve-alert").forEach(btn => {
        btn.addEventListener("click", async (e) => {
            e.stopPropagation();
            const alertId = btn.dataset.alertId;
            const action = btn.dataset.action; // "acknowledged" or "resolved"
            const label = action === "resolved" ? "resolving" : "acknowledging";
            const reason = prompt(`Reason for ${label} this alert (optional):`);
            if (reason === null) return; // cancelled
            try {
                await apiPostJson(`/api/alerts/${alertId}/resolve`, { status: action, reason: reason || null });
                const cell = btn.closest("td");
                const badge = action === "resolved" ? "badge-green" : "badge-blue";
                const reasonAttr = reason ? ` title="${reason.replace(/"/g, '&quot;')}"` : "";
                if (cell) {
                    cell.innerHTML = `<span class="badge ${badge}"${reasonAttr}>${action}</span> <button class="btn-sm btn-outline btn-reopen-alert" data-alert-id="${alertId}">Reopen</button>`;
                    bindReopenButtons(cell);
                }
                toast(`Alert ${action}`);
            } catch (err) {
                toast("Failed: " + err.message);
            }
        });
    });
    // Reopen buttons
    bindReopenButtons();
}

function bindReopenButtons(scope) {
    const root = scope || document;
    root.querySelectorAll(".btn-reopen-alert").forEach(btn => {
        btn.addEventListener("click", async (e) => {
            e.stopPropagation();
            const alertId = btn.dataset.alertId;
            try {
                await apiPost(`/api/alerts/${alertId}/reopen`);
                toast("Alert reopened");
                await navigate("dashboard");
            } catch (err) {
                toast("Failed: " + err.message);
            }
        });
    });
}

async function renderActionsContent() {
    const actions = await api("/api/actions");
    let owners = [];
    try {
        const allPeople = await api("/api/people");
        owners = allPeople.filter(p => p.role === "BI").map(p => p.name);
    } catch(e) {}

    const open = actions.filter(a => a.status === "open").length;
    const investigating = actions.filter(a => a.status === "investigating").length;
    const acknowledged = actions.filter(a => a.status === "acknowledged").length;
    const resolved = actions.filter(a => a.status === "resolved" || a.status === "expected").length;

    const statusOptions = ["open", "acknowledged", "investigating", "expected", "resolved"];

    // Build owner options HTML for assignment dropdowns
    const ownerOptionsHtml = owners.map(o => `<option value="${esc(o)}">${esc(o)}</option>`).join("");

    function renderActionCards(filter, ownerFilter) {
        let filtered = filter === "all" ? actions : actions.filter(a => a.status === filter);
        if (ownerFilter && ownerFilter !== "all") {
            if (ownerFilter === "unassigned") {
                filtered = filtered.filter(a => !a.assigned_to);
            } else {
                filtered = filtered.filter(a => a.assigned_to === ownerFilter);
            }
        }

        if (filtered.length === 0) {
            return '<div class="empty-state">No actions match this filter</div>';
        }

        return `<div class="action-cards">${filtered.map(a => {
            const indColor = a.type.includes("outdated") || a.type.includes("error") || a.type.includes("degraded") ? "ind-red"
                           : a.type.includes("stale") || a.type.includes("at_risk") ? "ind-red"
                           : a.type.includes("broken") ? "ind-red"
                           : "ind-blue";

            const shortAsset = alertAssetDisplayName(a);
            const currentOwner = a.assigned_to || "";
            const historyEndpoint = _queryHistoryEndpointForAction(a);
            const assetTitle = a.asset_type === "report" && a.asset_id
                ? `<button type="button" class="action-asset-link action-go-report" data-report-id="${a.asset_id}">${esc(shortAsset)}</button>`
                : a.asset_type === "source" && a.asset_id
                ? `<button type="button" class="action-asset-link action-go-source" data-source-id="${a.asset_id}">${esc(shortAsset)}</button>`
                : esc(shortAsset);
            const queryChanges = (a.query_changes || []).map(change => `
                <div class="action-query-change">
                    <span>${esc(change.artifact_name)} <span class="badge badge-muted">${esc(String(change.language || "query").toUpperCase())}</span></span>
                    ${change.previous_version_id ? `<button type="button" class="btn-outline query-diff-open"
                        data-query-version="${change.version_id}"
                        data-query-previous="${change.previous_version_id}"
                        data-query-history-endpoint="${esc(historyEndpoint)}">View diff</button>` : ""}
                </div>
            `).join("");

            return `
                <div class="action-card" data-action-id="${a.id}">
                    <div class="action-indicator ${indColor}"></div>
                    <div class="action-body">
                        <div class="action-title">${assetTitle}</div>
                        <div class="action-meta">
                            ${actionTypeBadge(a.type)}
                            <span title="Views in the last 30 days">Views ${fmtInt(a.impact_views_30d || 0)}</span>
                            <select class="action-owner-select" data-action-id="${a.id}">
                                <option value=""${!currentOwner ? ' selected' : ''}>Unassigned</option>
                                ${owners.map(o => `<option value="${esc(o)}"${o === currentOwner ? ' selected' : ''}>${esc(o)}</option>`).join("")}
                            </select>
                            <span>${timeAgo(a.created_at)}</span>
                        </div>
                        ${a.notes ? `<div class="action-notes">${esc(a.notes)}</div>` : ""}
                        ${queryChanges ? `<div class="action-query-changes">${queryChanges}</div>` : ""}
                    </div>
                    <div class="action-controls">
                        <div class="status-pill-wrapper">
                            <button class="status-pill status-${a.status}" data-action-id="${a.id}" data-current="${a.status}">${a.status} <span class="pill-chevron">&#9662;</span></button>
                            <div class="status-dropdown" data-action-id="${a.id}">
                                ${statusOptions.map(s => `<div class="status-option status-${s}${s === a.status ? ' active' : ''}" data-value="${s}">${s}</div>`).join("")}
                            </div>
                        </div>
                    </div>
                </div>
            `;
        }).join("")}</div>`;
    }

    // Collect unique assigned owners for filter dropdown
    const assignedOwners = [...new Set(actions.map(a => a.assigned_to).filter(Boolean))].sort();

    // Store render function for re-rendering after filter change
    window._actionsData = { actions, renderActionCards, owners };

    const html = `
        <div class="summary-counts">
            <div class="summary-count"><span class="count-num" style="color:var(--red)">${open}</span><span class="count-label">open</span></div>
            <div class="summary-count"><span class="count-num" style="color:var(--blue)">${acknowledged}</span><span class="count-label">acknowledged</span></div>
            <div class="summary-count"><span class="count-num" style="color:var(--yellow)">${investigating}</span><span class="count-label">investigating</span></div>
            <div class="summary-count"><span class="count-num" style="color:var(--green)">${resolved}</span><span class="count-label">resolved</span></div>
        </div>

        <div class="action-filters">
            <div class="action-filters-row">
                <button class="action-filter-btn active" data-filter="all">All (${actions.length})</button>
                <button class="action-filter-btn" data-filter="open">Open (${open})</button>
                <button class="action-filter-btn" data-filter="acknowledged">Acknowledged (${acknowledged})</button>
                <button class="action-filter-btn" data-filter="investigating">Investigating (${investigating})</button>
                <button class="action-filter-btn" data-filter="resolved">Resolved (${resolved})</button>
                <button class="action-filter-btn" data-filter="expected" title="Sources that are intentionally degraded (e.g. quarterly data)">Expected (${actions.filter(a => a.status === "expected").length})</button>
            </div>
            <select id="action-owner-filter" class="action-owner-filter">
                <option value="all">All owners</option>
                <option value="unassigned">Unassigned</option>
                ${assignedOwners.map(o => `<option value="${esc(o)}">${esc(o)}</option>`).join("")}
            </select>
        </div>

        <div id="action-list">
            ${renderActionCards("all", "all")}
        </div>
    `;
    return { html, open, total: actions.length };
}

function _getActiveActionFilters() {
    const activeBtn = document.querySelector(".action-filter-btn.active");
    const statusFilter = activeBtn ? activeBtn.dataset.filter : "all";
    const ownerSelect = document.getElementById("action-owner-filter");
    const ownerFilter = ownerSelect ? ownerSelect.value : "all";
    return { statusFilter, ownerFilter };
}

function _reRenderActionList() {
    const container = document.getElementById("action-list");
    if (!container || !window._actionsData) return;
    const { statusFilter, ownerFilter } = _getActiveActionFilters();
    container.innerHTML = window._actionsData.renderActionCards(statusFilter, ownerFilter);
    bindActionStatusSelects();
    bindActionOwnerSelects();
    bindActionAssetLinks();
    bindQueryDiffButtons(container);
}

function bindActionsTab() {
    // Status filter buttons
    document.querySelectorAll(".action-filter-btn").forEach(btn => {
        btn.addEventListener("click", () => {
            document.querySelectorAll(".action-filter-btn").forEach(b => b.classList.remove("active"));
            btn.classList.add("active");
            _reRenderActionList();
        });
    });

    // Owner filter dropdown
    const ownerFilter = document.getElementById("action-owner-filter");
    if (ownerFilter) {
        ownerFilter.addEventListener("change", () => _reRenderActionList());
    }

    bindActionStatusSelects();
    bindActionOwnerSelects();
    bindActionAssetLinks();
    bindQueryDiffButtons(document);
}

function bindActionAssetLinks() {
    document.querySelectorAll(".action-go-report").forEach(button => {
        if (button.dataset.actionAssetBound === "1") return;
        button.dataset.actionAssetBound = "1";
        button.addEventListener("click", async event => {
            event.stopPropagation();
            const reportId = Number(button.dataset.reportId);
            await navigate("reports");
            const reports = await api("/api/reports").catch(() => []);
            const report = reports.find(item => Number(item.id) === reportId);
            if (report) await showReportDetail(report);
        });
    });
    document.querySelectorAll(".action-go-source").forEach(button => {
        if (button.dataset.actionAssetBound === "1") return;
        button.dataset.actionAssetBound = "1";
        button.addEventListener("click", async event => {
            event.stopPropagation();
            const sourceId = Number(button.dataset.sourceId);
            await navigate("sources");
            const source = await api(`/api/sources/${sourceId}`).catch(() => null);
            if (source) await showSourceDetail(source);
        });
    });
}

function bindIssuesPage() {
    bindAlertsTab();
}

function bindActionStatusSelects() {
    // Close any open dropdown when clicking outside (register once)
    if (!window._statusDropdownOutsideClick) {
        window._statusDropdownOutsideClick = true;
        document.addEventListener("click", (e) => {
            if (!e.target.closest(".status-pill-wrapper")) {
                document.querySelectorAll(".status-dropdown.visible").forEach(d => d.classList.remove("visible"));
                document.querySelectorAll(".status-pill.open").forEach(p => p.classList.remove("open"));
            }
        });
    }

    // Pill click → toggle dropdown
    document.querySelectorAll(".status-pill").forEach(pill => {
        pill.addEventListener("click", (e) => {
            e.stopPropagation();
            const wrapper = pill.closest(".status-pill-wrapper");
            const dropdown = wrapper.querySelector(".status-dropdown");
            const wasOpen = dropdown.classList.contains("visible");

            // Close all other dropdowns first
            document.querySelectorAll(".status-dropdown.visible").forEach(d => d.classList.remove("visible"));
            document.querySelectorAll(".status-pill.open").forEach(p => p.classList.remove("open"));

            if (!wasOpen) {
                dropdown.classList.add("visible");
                pill.classList.add("open");
            }
        });
    });

    // Option click → update status
    document.querySelectorAll(".status-option").forEach(option => {
        option.addEventListener("click", async (e) => {
            e.stopPropagation();
            const dropdown = option.closest(".status-dropdown");
            const actionId = dropdown.dataset.actionId;
            const newStatus = option.dataset.value;
            const wrapper = option.closest(".status-pill-wrapper");
            const pill = wrapper.querySelector(".status-pill");

            // Close dropdown
            dropdown.classList.remove("visible");
            pill.classList.remove("open");

            // Optimistic UI update
            pill.className = `status-pill status-${newStatus}`;
            pill.innerHTML = `${newStatus} <span class="pill-chevron">&#9662;</span>`;
            pill.dataset.current = newStatus;

            // Mark active option
            dropdown.querySelectorAll(".status-option").forEach(o => o.classList.remove("active"));
            option.classList.add("active");

            try {
                await apiPatch(`/api/actions/${actionId}`, { status: newStatus });
                toast(`Action #${actionId} updated to ${newStatus}`);
            } catch (err) {
                toast("Failed to update: " + err.message);
                navigate("dashboard");
            }
        });
    });
}


function bindActionOwnerSelects() {
    document.querySelectorAll(".action-owner-select").forEach(select => {
        select.addEventListener("change", async (e) => {
            const actionId = select.dataset.actionId;
            const newOwner = select.value || null;
            try {
                await apiPatch(`/api/actions/${actionId}`, { assigned_to: newOwner });
                // Update cached data so filters stay consistent
                if (window._actionsData) {
                    const action = window._actionsData.actions.find(a => a.id == actionId);
                    if (action) action.assigned_to = newOwner;
                }
                toast(`Action #${actionId} assigned to ${newOwner || "unassigned"}`);
            } catch (err) {
                toast("Failed to assign: " + err.message);
            }
        });
    });
}

async function renderActions() {
    const result = await renderActionsContent();
    return `
        <div class="page-header">
            <h1>Actions</h1>
            <span class="subtitle">${result.open} open of ${result.total} total</span>
        </div>
        ${result.html}
    `;
}


/** Extract a short display name from a source name string (no extension for files). */
function shortNameFromPath(fullName) {
    if (!fullName) return "";
    // Handle both forward slashes and backslashes
    const normalized = fullName.replace(/\\/g, "/");
    const lastSlash = normalized.lastIndexOf("/");
    const base = lastSlash >= 0 ? normalized.substring(lastSlash + 1) : normalized;
    // For DB-style names like "dbo.Orders", keep as-is
    if (base.includes(".") && !/\.(csv|xlsx|xls|json|parquet|txt)$/i.test(base)) return base;
    // Strip file extension
    const dot = base.lastIndexOf(".");
    return dot > 0 ? base.substring(0, dot) : base;
}

// ── Changelog ──

async function renderChangelog() {
    const entries = await api("/api/changelog");

    // Group by date (day)
    const grouped = {};
    for (const e of entries) {
        const day = e.date ? e.date.substring(0, 10) : "Unknown";
        if (!grouped[day]) grouped[day] = [];
        grouped[day].push(e);
    }

    const days = Object.keys(grouped).sort().reverse();

    const rows = days.map(day => {
        const d = new Date(day + "T00:00:00Z");
        const label = d.toLocaleDateString("en-US", { timeZone: "Asia/Dubai", year: "numeric", month: "long", day: "numeric" });
        const items = grouped[day].map(e => {
            return `
                <div class="changelog-item">
                    <div class="changelog-body">
                        <div class="changelog-title">${esc(e.title)}</div>
                        <div class="changelog-desc">${esc(e.description)}</div>
                    </div>
                    <span class="changelog-commit">${esc(e.commit)}</span>
                </div>
            `;
        }).join("");
        return `
            <div class="changelog-day">
                <div class="changelog-date">${label}</div>
                ${items}
            </div>
        `;
    }).join("");

    const flowchart = `
        <div class="flowchart-wrap">
            <div class="flowchart-title">Data Governance Pipeline</div>
            <div class="flowchart-sub">Hover each step for details</div>
            <div class="fc-pipeline">
                <div class="fc-col">
                    <div class="fc-tip"><b>Data Input</b>.pbix report files and TMDL exports from the shared network folder.</div>
                    <div class="fc-ico">
                        <svg viewBox="0 0 34 34" fill="none">
                            <rect x="22" y="4" width="5" height="26" rx="2.5" fill="#F2C811"/>
                            <rect x="14.5" y="10" width="5" height="20" rx="2.5" fill="#E8A40A"/>
                            <rect x="7" y="16" width="5" height="14" rx="2.5" fill="#DA9508"/>
                        </svg>
                    </div>
                    <div class="fc-lbl">Power BI</div>
                </div>
                <div class="fc-harr"></div>
                <div class="fc-col">
                    <div class="fc-tip"><b>Python Scanner</b>Opens each report, extracts all data sources, deduplicates across reports, detects changes.</div>
                    <div class="fc-ico">
                        <svg viewBox="0 0 34 34" fill="none">
                            <path d="M16.9 4C11.5 4 11.8 6.4 11.8 6.4v2.5h5.3v.8H9.6S5.5 9.2 5.5 14.7s3.6 5.3 3.6 5.3h2.1v-2.5s-.1-3.6 3.5-3.6h5.1s3.4.1 3.4-3.3V6.9S23.7 4 16.9 4Zm-2.8 1.7c.5 0 1 .4 1 1s-.4 1-1 1c-.5 0-1-.4-1-1s.5-1 1-1Z" fill="#3776AB"/>
                            <path d="M17.1 30c5.4 0 5.1-2.4 5.1-2.4v-2.5h-5.3v-.8h7.5s4.1.5 4.1-5c0-5.5-3.6-5.3-3.6-5.3h-2.1v2.5s.1 3.6-3.5 3.6h-5.1s-3.4-.1-3.4 3.3v3.7S10.3 30 17.1 30Zm2.8-1.7c-.5 0-1-.4-1-1s.4-1 1-1 1 .4 1 1-.5 1-1 1Z" fill="#FFD43B"/>
                        </svg>
                    </div>
                    <div class="fc-lbl">Scanner</div>
                    <div class="fc-branch">
                        <div class="fc-vline"></div>
                        <div class="fc-vtag">discovers</div>
                        <div class="fc-chips">
                            <div class="fc-chip"><svg viewBox="0 0 24 24" fill="none" stroke="#86868b" stroke-width="1.5"><path d="M20.25 6.375c0 2.278-3.694 4.125-8.25 4.125S3.75 8.653 3.75 6.375m16.5 0c0-2.278-3.694-4.125-8.25-4.125S3.75 4.097 3.75 6.375m16.5 0v4.875c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125V6.375"/></svg>SQL Server</div>
                            <div class="fc-chip"><svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="6" stroke="#336791" stroke-width="1.5"/><path d="M12 6v12" stroke="#336791" stroke-width="1"/></svg>PostgreSQL</div>
                            <div class="fc-chip"><svg viewBox="0 0 24 24" fill="none"><rect x="4" y="4" width="16" height="16" rx="2" stroke="#217346" stroke-width="1.5"/><path d="M8 8h8M8 12h8M8 16h5" stroke="#217346" stroke-width="1"/></svg>Excel</div>
                            <div class="fc-chip"><svg viewBox="0 0 24 24" fill="none" stroke="#86868b" stroke-width="1.5"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/></svg>CSV</div>
                        </div>
                    </div>
                </div>
                <div class="fc-harr"></div>
                <div class="fc-col">
                    <div class="fc-tip"><b>governance.db</b>Single SQLite file. All sources, reports, lineage, alerts, actions, and scan history.</div>
                    <div class="fc-ico">
                        <svg viewBox="0 0 34 34" fill="none">
                            <ellipse cx="17" cy="9" rx="10" ry="4" stroke="#5E5CE6" stroke-width="2" fill="none"/>
                            <path d="M7 9v16c0 2.2 4.5 4 10 4s10-1.8 10-4V9" stroke="#5E5CE6" stroke-width="2" fill="none"/>
                            <path d="M7 17c0 2.2 4.5 4 10 4s10-1.8 10-4" stroke="#5E5CE6" stroke-width="1.5" fill="none" opacity="0.4"/>
                        </svg>
                    </div>
                    <div class="fc-lbl">SQLite</div>
                    <div class="fc-branch">
                        <div class="fc-vline"></div>
                        <div class="fc-vtag">stores</div>
                        <div class="fc-chips">
                            <div class="fc-chip">Sources</div>
                            <div class="fc-chip">Reports</div>
                            <div class="fc-chip">Lineage</div>
                            <div class="fc-chip">History</div>
                        </div>
                    </div>
                </div>
                <div class="fc-harr"></div>
                <div class="fc-col">
                    <div class="fc-tip"><b>Freshness Monitor</b>Checks file dates and database timestamps. Configurable thresholds per source.</div>
                    <div class="fc-ico">
                        <svg viewBox="0 0 34 34" fill="none">
                            <circle cx="17" cy="17" r="12" stroke="#34C759" stroke-width="2" fill="none"/>
                            <circle cx="17" cy="17" r="1.5" fill="#34C759"/>
                            <line x1="17" y1="17" x2="17" y2="9" stroke="#34C759" stroke-width="2" stroke-linecap="round"/>
                            <line x1="17" y1="17" x2="23" y2="20" stroke="#34C759" stroke-width="1.5" stroke-linecap="round"/>
                        </svg>
                    </div>
                    <div class="fc-lbl">Freshness</div>
                    <div class="fc-branch">
                        <div class="fc-vline"></div>
                        <div class="fc-vtag">classifies</div>
                        <div class="fc-chips">
                            <div class="fc-chip"><div class="fc-dot fc-dot-g"></div> Fresh</div>
                            <div class="fc-chip"><div class="fc-dot fc-dot-y"></div> Stale</div>
                            <div class="fc-chip"><div class="fc-dot fc-dot-r"></div> Outdated</div>
                        </div>
                    </div>
                </div>
                <div class="fc-harr"></div>
                <div class="fc-col">
                    <div class="fc-tip"><b>Alerts &amp; Actions</b>Auto-created for stale/broken sources. Assigned to report owners. Tracked to resolution.</div>
                    <div class="fc-ico">
                        <svg viewBox="0 0 34 34" fill="none">
                            <path d="M25 14a8 8 0 1 0-16 0c0 8-3.5 10-3.5 10h23S25 22 25 14Z" stroke="#FF3B30" stroke-width="2" fill="none"/>
                            <path d="M19.5 28a2.5 2.5 0 0 1-5 0" stroke="#FF3B30" stroke-width="2" fill="none"/>
                        </svg>
                    </div>
                    <div class="fc-lbl">Alerts</div>
                    <div class="fc-branch">
                        <div class="fc-vline"></div>
                        <div class="fc-vtag">workflow</div>
                        <div class="fc-chips">
                            <div class="fc-chip"><div class="fc-dot fc-dot-r"></div> Open</div>
                            <div class="fc-chip"><div class="fc-dot fc-dot-y"></div> Investigating</div>
                            <div class="fc-chip"><div class="fc-dot fc-dot-g"></div> Resolved</div>
                        </div>
                    </div>
                </div>
                <div class="fc-harr"></div>
                <div class="fc-col">
                    <div class="fc-tip"><b>Web Dashboard</b>Browser-based panel for the whole team. Health KPIs, lineage maps, alert triage, AI assistant.</div>
                    <div class="fc-ico">
                        <svg viewBox="0 0 34 34" fill="none">
                            <rect x="4" y="4" width="11" height="11" rx="2.5" stroke="#FF9500" stroke-width="2" fill="none"/>
                            <rect x="19" y="4" width="11" height="11" rx="2.5" stroke="#FF9500" stroke-width="2" fill="none"/>
                            <rect x="4" y="19" width="11" height="11" rx="2.5" stroke="#FF9500" stroke-width="2" fill="none"/>
                            <rect x="19" y="19" width="11" height="11" rx="2.5" stroke="#FF9500" stroke-width="2" fill="none"/>
                        </svg>
                    </div>
                    <div class="fc-lbl">Dashboard</div>
                </div>
            </div>
            <div class="fc-foot">governance.db is the only file to back up</div>
        </div>
    `;

    return `
        <div class="page-header">
            <h1>Changelog</h1>
            <span class="subtitle">${entries.length} updates</span>
        </div>
        ${flowchart}
        <div class="changelog-list">${rows || '<div style="color:var(--text-muted)">No changelog entries found.</div>'}</div>
    `;
}


function bindChangelogPage() {
    // Placeholder: no interactive elements currently needed
}


// ── Create Page ──

function _entityTypeBadge(type) {
    const labels = { source: "Source", report: "Report", upstream: "Upstream" };
    const colors = { source: "badge-blue", report: "badge-green", upstream: "badge-purple" };
    return `<span class="badge ${colors[type] || 'badge-muted'}">${labels[type] || type}</span>`;
}

function _renderCreateForm(entity) {
    const opts = window._createOptions;
    if (!opts) return '';
    let fields = '';
    const ownerOpts = (opts.owners || []).map(o => `<option value="${o}">${o}</option>`).join('');
    const dayOpts = (opts.weekdays || []).map(d => `<option value="${d}">${d}</option>`).join('');

    if (entity === 'source') {
        const typeOpts = (opts.source_types || []).map(t => `<option value="${t}">${t}</option>`).join('');
        const upOpts = (opts.upstream_systems || []).map(u => `<option value="${u.id}">${u.name}</option>`).join('');
        const reportCheckboxes = (opts.reports || []).map(r =>
            `<label class="create-checkbox"><input type="checkbox" value="${r.id}" class="cf-report-cb"> ${r.name}</label>`
        ).join('');
        fields = `
            <div class="create-field"><label>Name <span class="required">*</span></label>
                <input type="text" id="cf-name" placeholder="e.g. dbo.Customers or sales_data.csv" required></div>
            <div class="create-field"><label>Type <span class="required">*</span></label>
                <select id="cf-type"><option value="">Choose...</option>${typeOpts}</select></div>
            <div class="create-field"><label>Connection Info</label>
                <input type="text" id="cf-connection_info" placeholder="Server/path"></div>
            <div class="create-field"><label>Source Query</label>
                <input type="text" id="cf-source_query" placeholder="SQL query or file path"></div>
            <div class="create-field"><label>Owner</label>
                <select id="cf-owner"><option value="">Choose...</option>${ownerOpts}</select></div>
            <div class="create-field"><label>Refresh Schedule</label>
                <select id="cf-refresh_schedule"><option value="">Choose...</option>${dayOpts}</select></div>
            <div class="create-field"><label>Tags</label>
                <input type="text" id="cf-tags" placeholder="comma-separated tags"></div>
            <div class="create-field"><label>Upstream System</label>
                <select id="cf-upstream_id"><option value="">None</option>${upOpts}</select></div>
            <div class="create-field create-field-full"><label>Associated Reports</label>
                <div class="create-checkbox-list" id="cf-report-list">${reportCheckboxes || '<span style="color:var(--text-dim)">No reports available</span>'}</div>
            </div>
        `;
    } else if (entity === 'report') {
        fields = `
            <div class="create-field"><label>Name <span class="required">*</span></label>
                <input type="text" id="cf-name" placeholder="e.g. Weekly Sales Report" required></div>
            <div class="create-field"><label>Report Owner</label>
                <select id="cf-owner"><option value="">Choose...</option>${ownerOpts}</select></div>
            <div class="create-field"><label>Business Owner</label>
                <select id="cf-business_owner"><option value="">Choose...</option>${ownerOpts}</select></div>
            <div class="create-field"><label>Frequency</label>
                <span class="freq-pair-create">
                    <select id="cf-freq-type"><option value="">--</option><option value="Weekly">Weekly</option><option value="Monthly">Monthly</option></select>
                    <select id="cf-freq-detail" style="display:none"><option value="">--</option></select>
                </span></div>
            <div class="create-field"><label>Power BI URL</label>
                <input type="url" id="cf-powerbi_url" placeholder="https://app.powerbi.com/..."></div>
        `;
    } else if (entity === 'upstream') {
        const codeOpts = (opts.upstream_codes || []).map(c => `<option value="${c}">${c}</option>`).join('');
        fields = `
            <div class="create-field"><label>Name <span class="required">*</span></label>
                <input type="text" id="cf-name" placeholder="e.g. GSCM - Global Supply Chain Master" required></div>
            <div class="create-field"><label>Code <span class="required">*</span></label>
                <select id="cf-code"><option value="">Choose...</option>${codeOpts}</select></div>
            <div class="create-field"><label>Refresh Day</label>
                <select id="cf-refresh_day"><option value="">Choose...</option>${dayOpts}</select></div>
        `;
    }

    const entityLabels = { source: 'Data Source', report: 'Report', upstream: 'Upstream System' };
    return `
        <div class="create-form">
            <h2>New ${entityLabels[entity]}</h2>
            <div class="create-fields">${fields}</div>
            <div class="create-form-actions">
                <button id="btn-create-submit" data-entity="${entity}">Create ${entityLabels[entity]}</button>
                <button class="btn-outline" id="btn-create-cancel">Cancel</button>
            </div>
        </div>
    `;
}

async function _handleCreateSubmit(e) {
    const entity = e.target.dataset.entity;
    const name = (document.getElementById('cf-name')?.value || '').trim();
    if (!name) { toast('Name is required'); return; }

    let body = { name };
    let url = `/api/create/${entity}`;

    if (entity === 'source') {
        const type = document.getElementById('cf-type')?.value;
        if (!type) { toast('Type is required'); return; }
        body.type = type;
        body.connection_info = document.getElementById('cf-connection_info')?.value || null;
        body.source_query = document.getElementById('cf-source_query')?.value || null;
        body.owner = document.getElementById('cf-owner')?.value || null;
        body.refresh_schedule = document.getElementById('cf-refresh_schedule')?.value || null;
        body.tags = document.getElementById('cf-tags')?.value || null;
        const upId = document.getElementById('cf-upstream_id')?.value;
        body.upstream_id = upId ? parseInt(upId) : null;
        const reportIds = [...document.querySelectorAll('.cf-report-cb:checked')].map(cb => parseInt(cb.value));
        body.report_ids = reportIds.length > 0 ? reportIds : null;
    } else if (entity === 'report') {
        body.owner = document.getElementById('cf-owner')?.value || null;
        body.business_owner = document.getElementById('cf-business_owner')?.value || null;
        const fType = document.getElementById('cf-freq-type')?.value;
        const fDetail = document.getElementById('cf-freq-detail')?.value;
        body.frequency = (fType && fDetail) ? `${fType} - ${fDetail}` : null;
        body.powerbi_url = document.getElementById('cf-powerbi_url')?.value || null;
    } else if (entity === 'upstream') {
        const code = document.getElementById('cf-code')?.value;
        if (!code) { toast('Code is required'); return; }
        body.code = code;
        body.refresh_day = document.getElementById('cf-refresh_day')?.value || null;
    }

    try {
        await apiPostJson(url, body);
        const label = entity === 'upstream' ? 'Upstream system' : entity.charAt(0).toUpperCase() + entity.slice(1);
        toast(`${label} "${name}" created`);
        navigate('create');
    } catch (err) {
        if (err.message.includes('409')) {
            toast('An entry with that name already exists');
        } else {
            toast('Failed: ' + err.message);
        }
    }
}

async function renderCreate() {
    const [options, customEntries] = await Promise.all([
        api("/api/create/options"),
        api("/api/create/custom-entries"),
    ]);
    window._createOptions = options;

    const entryTable = customEntries.length > 0 ? dataTable("dt-custom-entries", [
        { key: "entity_type", label: "Type", width: COL_W.sm, render: e => _entityTypeBadge(e.entity_type) },
        { key: "name", label: "Name", width: COL_W.lg, render: e => '<strong>' + e.name + '</strong>' },
        { key: "detail", label: "Detail", width: COL_W.xl, render: e => '<span style="color:var(--text-muted)">' + (e.detail || '-') + '</span>' },
        { key: "created_at", label: "Created", width: COL_W.md, render: e => '<span style="color:var(--text-muted)" title="' + formatDate(e.created_at) + '">' + timeAgo(e.created_at) + '</span>', sortVal: e => e.created_at || '' },
        { key: "actions", label: "", width: COL_W.md, filterable: false, sortable: false, render: e => `<div class="ce-actions">
            <button class="btn-sm btn-outline ce-edit-btn" data-id="${e.id}" data-type="${e.entity_type}">Edit</button>
            <button class="btn-sm btn-outline btn-danger-outline ce-delete-btn" data-id="${e.id}" data-type="${e.entity_type}">Delete</button>
        </div>` },
    ], customEntries) : '<div class="empty-state">No custom entries yet</div>';

    const assetsContent = `
        <div class="create-type-selector">
            <button class="create-type-btn" data-entity="report">Report</button>
            <button class="create-type-btn" data-entity="source">Data Source</button>
            <button class="create-type-btn" data-entity="upstream">Upstream System</button>
        </div>

        <div id="create-form-container">
            <div class="create-prompt" style="text-align:center;padding:2.5rem 1rem;color:var(--text-muted);font-size:0.9rem">
                <div style="font-size:1.2rem;margin-bottom:0.75rem;opacity:0.4">+</div>
                <div>Select an asset type above to create a new entry</div>
            </div>
        </div>

        <div class="section" style="margin-top:2rem">
            <h2 class="create-history-toggle" style="cursor:pointer;user-select:none">
                Custom Entries (${customEntries.length})
                <span style="font-size:0.72rem;font-weight:400;color:var(--text-dim)"> - click to expand</span>
            </h2>
            <div id="create-history-body" style="display:none">
                ${entryTable}
            </div>
        </div>
    `;

    return `
        <div class="page-header">
            <h1>Create Artifacts</h1>
            <span class="subtitle">Manually add reports, sources and upstream systems</span>
        </div>

        ${assetsContent}
    `;
}

function bindCreatePage() {
    document.querySelectorAll('.create-type-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.create-type-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            const container = document.getElementById('create-form-container');
            container.innerHTML = _renderCreateForm(btn.dataset.entity);
            document.getElementById('btn-create-submit').addEventListener('click', _handleCreateSubmit);
            // Wire linked frequency dropdowns in create form
            const cfType = document.getElementById('cf-freq-type');
            const cfDetail = document.getElementById('cf-freq-detail');
            if (cfType && cfDetail) {
                cfType.addEventListener('change', () => {
                    cfDetail.innerHTML = _freqDetailOpts(cfType.value, "");
                    cfDetail.style.display = cfType.value ? "" : "none";
                });
            }
            document.getElementById('btn-create-cancel').addEventListener('click', () => {
                container.innerHTML = '';
                document.querySelectorAll('.create-type-btn').forEach(b => b.classList.remove('active'));
            });
        });
    });

    const toggle = document.querySelector('.create-history-toggle');
    if (toggle) {
        toggle.addEventListener('click', () => {
            const body = document.getElementById('create-history-body');
            if (body) {
                const showing = body.style.display !== 'none';
                body.style.display = showing ? 'none' : '';
                if (!showing) bindDataTables();
            }
        });
    }

    // Delete handler (event delegation)
    document.addEventListener('click', async (e) => {
        const delBtn = e.target.closest('.ce-delete-btn');
        if (!delBtn) return;
        e.stopPropagation();
        const id = delBtn.dataset.id;
        const type = delBtn.dataset.type;
        const label = type === 'upstream' ? 'upstream system' : type;
        if (!confirm(`Delete this ${label}? This cannot be undone.`)) return;
        try {
            await apiDelete(`/api/create/${type}/${id}`);
            toast(`${label.charAt(0).toUpperCase() + label.slice(1)} deleted`);
            navigate('create');
        } catch (err) {
            toast('Delete failed: ' + err.message);
        }
    });

    // Edit handler (event delegation)
    document.addEventListener('click', async (e) => {
        const editBtn = e.target.closest('.ce-edit-btn');
        if (!editBtn) return;
        e.stopPropagation();
        const id = editBtn.dataset.id;
        const type = editBtn.dataset.type;
        try {
            let entity;
            if (type === 'source') {
                entity = await api(`/api/sources/${id}`);
            } else if (type === 'report') {
                entity = await api(`/api/reports/${id}`);
            } else if (type === 'upstream') {
                const upstreams = await api('/api/schedules/upstream-systems');
                entity = upstreams.find(u => u.id === parseInt(id));
                if (!entity) throw new Error('Upstream not found');
            }
            _showEditForm(type, id, entity);
        } catch (err) {
            toast('Failed to load entry: ' + err.message);
        }
    });
}

function _showEditForm(type, id, entity) {
    const container = document.getElementById('create-form-container');
    if (!container) return;
    // Deselect type buttons
    document.querySelectorAll('.create-type-btn').forEach(b => b.classList.remove('active'));

    const opts = window._createOptions;
    if (!opts) return;
    let fields = '';
    const ownerOpts = (opts.owners || []).map(o => `<option value="${o}" ${entity.owner === o ? 'selected' : ''}>${o}</option>`).join('');
    const dayOpts = (opts.weekdays || []).map(d => `<option value="${d}">${d}</option>`).join('');

    if (type === 'source') {
        const typeOpts = (opts.source_types || []).map(t => `<option value="${t}" ${entity.type === t ? 'selected' : ''}>${t}</option>`).join('');
        const upOpts = (opts.upstream_systems || []).map(u => `<option value="${u.id}" ${entity.upstream_id === u.id ? 'selected' : ''}>${u.name}</option>`).join('');
        fields = `
            <div class="create-field"><label>Name <span class="required">*</span></label>
                <input type="text" id="cf-name" value="${esc(entity.name)}" required></div>
            <div class="create-field"><label>Type <span class="required">*</span></label>
                <select id="cf-type"><option value="">Choose...</option>${typeOpts}</select></div>
            <div class="create-field"><label>Connection Info</label>
                <input type="text" id="cf-connection_info" value="${esc(entity.connection_info)}"></div>
            <div class="create-field"><label>Source Query</label>
                <input type="text" id="cf-source_query" value="${esc(entity.source_query)}"></div>
            <div class="create-field"><label>Owner</label>
                <select id="cf-owner"><option value="">Choose...</option>${ownerOpts}</select></div>
            <div class="create-field"><label>Refresh Schedule</label>
                <select id="cf-refresh_schedule"><option value="">Choose...</option>${dayOpts.replace(`value="${entity.refresh_schedule}"`, `value="${entity.refresh_schedule}" selected`)}</select></div>
            <div class="create-field"><label>Tags</label>
                <input type="text" id="cf-tags" value="${esc(entity.tags)}"></div>
            <div class="create-field"><label>Upstream System</label>
                <select id="cf-upstream_id"><option value="">None</option>${upOpts}</select></div>
        `;
    } else if (type === 'report') {
        const boOpts = (opts.owners || []).map(o => `<option value="${o}" ${entity.business_owner === o ? 'selected' : ''}>${o}</option>`).join('');
        const editFreq = entity.frequency || "";
        const editType = editFreq.startsWith("Monthly") ? "Monthly" : editFreq.startsWith("Weekly") ? "Weekly" : "";
        const editDetail = editFreq.replace(/^(Weekly|Monthly) - /, "");
        fields = `
            <div class="create-field"><label>Name <span class="required">*</span></label>
                <input type="text" id="cf-name" value="${esc(entity.name)}" required></div>
            <div class="create-field"><label>Report Owner</label>
                <select id="cf-owner"><option value="">Choose...</option>${ownerOpts}</select></div>
            <div class="create-field"><label>Business Owner</label>
                <select id="cf-business_owner"><option value="">Choose...</option>${boOpts}</select></div>
            <div class="create-field"><label>Frequency</label>
                <span class="freq-pair-create">
                    <select id="cf-freq-type"><option value="">--</option><option value="Weekly"${editType === "Weekly" ? " selected" : ""}>Weekly</option><option value="Monthly"${editType === "Monthly" ? " selected" : ""}>Monthly</option></select>
                    <select id="cf-freq-detail" ${!editType ? 'style="display:none"' : ""}>${_freqDetailOpts(editType, editDetail)}</select>
                </span></div>
            <div class="create-field"><label>Power BI URL</label>
                <input type="url" id="cf-powerbi_url" value="${entity.powerbi_url || ''}"></div>
        `;
    } else if (type === 'upstream') {
        const codeOpts = (opts.upstream_codes || []).map(c => `<option value="${c}" ${entity.code === c ? 'selected' : ''}>${c}</option>`).join('');
        fields = `
            <div class="create-field"><label>Name <span class="required">*</span></label>
                <input type="text" id="cf-name" value="${esc(entity.name)}" required></div>
            <div class="create-field"><label>Code <span class="required">*</span></label>
                <select id="cf-code"><option value="">Choose...</option>${codeOpts}</select></div>
            <div class="create-field"><label>Refresh Day</label>
                <select id="cf-refresh_day"><option value="">Choose...</option>${dayOpts.replace(`value="${entity.refresh_day}"`, `value="${entity.refresh_day}" selected`)}</select></div>
        `;
    }

    const entityLabels = { source: 'Data Source', report: 'Report', upstream: 'Upstream System' };
    container.innerHTML = `
        <div class="create-form">
            <h2>Edit ${entityLabels[type]}</h2>
            <div class="create-fields">${fields}</div>
            <div class="create-form-actions">
                <button id="btn-edit-submit" data-entity="${type}" data-id="${id}">Save Changes</button>
                <button class="btn-outline" id="btn-edit-cancel">Cancel</button>
            </div>
        </div>
    `;
    container.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

    // Wire linked frequency dropdowns in edit form
    const efType = document.getElementById('cf-freq-type');
    const efDetail = document.getElementById('cf-freq-detail');
    if (efType && efDetail) {
        efType.addEventListener('change', () => {
            efDetail.innerHTML = _freqDetailOpts(efType.value, "");
            efDetail.style.display = efType.value ? "" : "none";
        });
    }

    document.getElementById('btn-edit-submit').addEventListener('click', async (e) => {
        const entType = e.target.dataset.entity;
        const entId = e.target.dataset.id;
        let body = {};

        if (entType === 'source') {
            body.name = document.getElementById('cf-name')?.value || null;
            body.type = document.getElementById('cf-type')?.value || null;
            body.connection_info = document.getElementById('cf-connection_info')?.value || null;
            body.source_query = document.getElementById('cf-source_query')?.value || null;
            body.owner = document.getElementById('cf-owner')?.value || null;
            body.refresh_schedule = document.getElementById('cf-refresh_schedule')?.value || null;
            body.tags = document.getElementById('cf-tags')?.value || null;
            const upId = document.getElementById('cf-upstream_id')?.value;
            body.upstream_id = upId ? parseInt(upId) : null;
        } else if (entType === 'report') {
            body.name = document.getElementById('cf-name')?.value || null;
            body.owner = document.getElementById('cf-owner')?.value || null;
            body.business_owner = document.getElementById('cf-business_owner')?.value || null;
            const efType = document.getElementById('cf-freq-type')?.value;
            const efDetail = document.getElementById('cf-freq-detail')?.value;
            body.frequency = (efType && efDetail) ? `${efType} - ${efDetail}` : null;
            body.powerbi_url = document.getElementById('cf-powerbi_url')?.value || null;
        } else if (entType === 'upstream') {
            body.name = document.getElementById('cf-name')?.value || null;
            body.code = document.getElementById('cf-code')?.value || null;
            body.refresh_day = document.getElementById('cf-refresh_day')?.value || null;
        }

        try {
            await apiPatch(`/api/create/${entType}/${entId}`, body);
            toast('Changes saved');
            navigate('create');
        } catch (err) {
            toast('Update failed: ' + err.message);
        }
    });

    document.getElementById('btn-edit-cancel').addEventListener('click', () => {
        container.innerHTML = '';
    });
}


// ── Data Quality page ──

const _DQ_TYPE_LABELS = {
    row_count_range: "Row count range",
    row_count_change: "Row count change",
    null_rate: "Null rate",
    duplicate_key: "Duplicate key",
    value_range: "Value range",
};

function _dqSeverityBadge(severity) {
    if (severity === "critical") return '<span class="badge badge-red">high</span>';
    if (severity === "warning") return '<span class="badge badge-yellow">medium</span>';
    return '<span class="badge badge-muted">low</span>';
}

function _dqStatusBadge(status) {
    if (status === "pass") return '<span class="badge badge-green">passed</span>';
    if (status === "fail" || status === "error") return `<span class="badge badge-red">${esc(status)}</span>`;
    if (status === "skipped") return '<span class="badge badge-yellow">waiting</span>';
    return '<span class="badge badge-muted">not run</span>';
}

function _dqConfigSummary(check) {
    const c = check.config || {};
    if (check.type === "row_count_range") return `Min ${c.min_rows ?? "-"}, max ${c.max_rows ?? "-"}`;
    if (check.type === "row_count_change") return `Drop ${c.max_drop_pct ?? "-"}%, increase ${c.max_increase_pct ?? "-"}%`;
    if (check.type === "null_rate") return `${c.column}: max ${c.max_null_pct}% null`;
    if (check.type === "duplicate_key") return `${(c.columns || []).join(", ")}: max ${c.max_duplicate_rows ?? 0} duplicate rows`;
    if (check.type === "value_range") return `${c.column}: ${c.min_value ?? "-"} to ${c.max_value ?? "-"}`;
    return JSON.stringify(c);
}

async function renderDataQuality() {
    const [checks, sources, typeData] = await Promise.all([
        api("/api/data-quality/checks"),
        api("/api/sources"),
        api("/api/data-quality/types"),
    ]);
    window._dqChecks = checks;
    window._dqSources = sources;
    window._dqTypes = typeData.types || [];

    const counts = { pass: 0, fail: 0, error: 0, skipped: 0, pending: 0 };
    checks.filter(c => c.enabled).forEach(c => {
        const key = c.latest_status || "pending";
        counts[key] = (counts[key] || 0) + 1;
    });
    const cols = [
        { key: "latest_status", label: "Status", width: COL_W.sm, render: c => _dqStatusBadge(c.latest_status), sortVal: c => c.latest_status || "pending" },
        { key: "name", label: "Check", width: COL_W.lg, render: c => `<strong>${esc(c.name)}</strong>${c.enabled ? "" : '<br><span style="color:var(--text-dim);font-size:0.7rem">disabled</span>'}` },
        { key: "source_name", label: "Source", width: COL_W.lg },
        { key: "type", label: "Rule", width: COL_W.md, render: c => esc(_DQ_TYPE_LABELS[c.type] || c.type) },
        { key: "config", label: "Limits", width: COL_W.lg, render: c => `<span style="white-space:normal;color:var(--text-secondary)">${esc(_dqConfigSummary(c))}</span>`, sortVal: c => _dqConfigSummary(c) },
        { key: "severity", label: "Severity", width: COL_W.sm, render: c => _dqSeverityBadge(c.severity) },
        { key: "latest_value", label: "Value", width: COL_W.sm, render: c => c.latest_value == null ? "-" : esc(c.latest_value) },
        { key: "latest_ran_at", label: "Last run", width: COL_W.md, render: c => c.latest_ran_at ? `<span title="${esc(formatDate(c.latest_ran_at))}">${timeAgo(c.latest_ran_at)}</span>` : "-" },
        { key: "latest_message", label: "Result", width: COL_W.xl, render: c => `<span style="white-space:normal;color:var(--text-secondary)">${esc(c.latest_message || "Not run yet")}</span>` },
        { key: "_actions", label: "", width: COL_W.md, filterable: false, sortable: false, render: c => `
            <div style="display:flex;gap:0.3rem;flex-wrap:wrap">
                <button class="btn-sm btn-outline dq-run" data-id="${c.id}">Run</button>
                <button class="btn-sm btn-outline dq-edit" data-id="${c.id}">Edit</button>
                <button class="btn-sm btn-outline dq-toggle" data-id="${c.id}" data-enabled="${c.enabled ? "1" : "0"}">${c.enabled ? "Disable" : "Enable"}</button>
            </div>` },
    ];
    return `
        <div class="page-header">
            <h1>Data Quality</h1>
            <span class="subtitle">Scheduled read-only checks against governed sources</span>
            <a class="btn-outline" href="#dataauditor">AI Auditor</a>
            <button class="btn-outline" id="btn-dq-new">+ New Check</button>
            <button class="btn-new-task" id="btn-dq-run-all">Run all checks</button>
        </div>
        <div class="summary-counts" aria-label="Data-quality check summary">
            <div class="summary-count"><span class="count-num">${checks.filter(c => c.enabled).length}</span><span>Enabled</span></div>
            <div class="summary-count"><span class="count-num">${counts.pass}</span><span>Passed</span></div>
            <div class="summary-count"><span class="count-num">${counts.fail + counts.error}</span><span>Need attention</span></div>
            <div class="summary-count"><span class="count-num">${counts.skipped + counts.pending}</span><span>Waiting</span></div>
        </div>
        <div id="dq-form-area"></div>
        ${checks.length ? dataTable("dt-data-quality", cols, checks) : '<div class="empty-state">No checks configured. Create a row-count or PostgreSQL column check to start monitoring data validity.</div>'}
        <div class="section-card" style="margin-top:1rem">
            <h2 style="margin-bottom:0.5rem">How execution works</h2>
            <p style="color:var(--text-secondary);font-size:0.82rem">Checks run automatically after every source probe. PostgreSQL checks use the existing read-only connection. A failed check creates an owned action and alert; a later pass closes both automatically.</p>
        </div>`;
}

function _dqConfigFields(type, config = {}) {
    if (type === "row_count_range") return `
        <div class="create-field"><label>Minimum rows</label><input id="dq-min-rows" type="number" min="0" value="${esc(config.min_rows ?? "")}"></div>
        <div class="create-field"><label>Maximum rows</label><input id="dq-max-rows" type="number" min="0" value="${esc(config.max_rows ?? "")}"></div>`;
    if (type === "row_count_change") return `
        <div class="create-field"><label>Maximum drop %</label><input id="dq-max-drop" type="number" min="0" max="100" step="0.1" value="${esc(config.max_drop_pct ?? "")}"></div>
        <div class="create-field"><label>Maximum increase %</label><input id="dq-max-increase" type="number" min="0" step="0.1" value="${esc(config.max_increase_pct ?? "")}"></div>`;
    if (type === "null_rate") return `
        <div class="create-field"><label>Column</label><input id="dq-column" value="${esc(config.column || "")}" required></div>
        <div class="create-field"><label>Maximum null %</label><input id="dq-max-null" type="number" min="0" max="100" step="0.1" value="${esc(config.max_null_pct ?? "")}" required></div>`;
    if (type === "duplicate_key") return `
        <div class="create-field"><label>Key columns</label><input id="dq-columns" value="${esc((config.columns || []).join(", "))}" placeholder="order_id, line_id" required></div>
        <div class="create-field"><label>Allowed duplicate rows</label><input id="dq-max-duplicates" type="number" min="0" value="${esc(config.max_duplicate_rows ?? 0)}"></div>`;
    return `
        <div class="create-field"><label>Column</label><input id="dq-column" value="${esc(config.column || "")}" required></div>
        <div class="create-field"><label>Minimum value</label><input id="dq-min-value" type="number" step="any" value="${esc(config.min_value ?? "")}"></div>
        <div class="create-field"><label>Maximum value</label><input id="dq-max-value" type="number" step="any" value="${esc(config.max_value ?? "")}"></div>`;
}

function _dqNumber(id) {
    const raw = document.getElementById(id)?.value;
    return raw == null || raw === "" ? null : Number(raw);
}

function _dqCollectConfig(type) {
    if (type === "row_count_range") return { min_rows: _dqNumber("dq-min-rows"), max_rows: _dqNumber("dq-max-rows") };
    if (type === "row_count_change") return { max_drop_pct: _dqNumber("dq-max-drop"), max_increase_pct: _dqNumber("dq-max-increase") };
    if (type === "null_rate") return { column: document.getElementById("dq-column").value.trim(), max_null_pct: _dqNumber("dq-max-null") };
    if (type === "duplicate_key") return { columns: document.getElementById("dq-columns").value.split(",").map(v => v.trim()).filter(Boolean), max_duplicate_rows: _dqNumber("dq-max-duplicates") };
    return { column: document.getElementById("dq-column").value.trim(), min_value: _dqNumber("dq-min-value"), max_value: _dqNumber("dq-max-value") };
}

function _showDqForm(check = null) {
    const area = document.getElementById("dq-form-area");
    if (!area) return;
    const sources = window._dqSources || [];
    const types = window._dqTypes || [];
    const selectedType = check?.type || "row_count_range";
    area.innerHTML = `
        <div class="create-form" style="margin-bottom:1.25rem">
            <h2>${check ? "Edit" : "New"} data-quality check</h2>
            <div class="create-fields">
                <div class="create-field"><label>Name *</label><input id="dq-name" value="${esc(check?.name || "")}" required></div>
                <div class="create-field"><label>Source *</label><select id="dq-source">${sources.map(s => `<option value="${s.id}"${s.id === check?.source_id ? " selected" : ""}>${esc(s.name)} (${esc(s.type)})</option>`).join("")}</select></div>
                <div class="create-field"><label>Rule *</label><select id="dq-type">${types.map(t => `<option value="${t.type}"${t.type === selectedType ? " selected" : ""}>${esc(t.label)}</option>`).join("")}</select></div>
                <div class="create-field"><label>Severity</label><select id="dq-severity"><option value="critical"${check?.severity === "critical" ? " selected" : ""}>Critical</option><option value="warning"${check?.severity === "warning" ? " selected" : ""}>Warning</option><option value="info"${check?.severity === "info" ? " selected" : ""}>Info</option></select></div>
                <div id="dq-config-fields" style="display:contents">${_dqConfigFields(selectedType, check?.config || {})}</div>
            </div>
            <div style="margin-top:0.75rem;display:flex;gap:0.5rem"><button class="btn-new-task" id="dq-save">${check ? "Save changes" : "Create check"}</button><button class="btn-outline" id="dq-cancel">Cancel</button></div>
        </div>`;
    document.getElementById("dq-type").addEventListener("change", e => {
        document.getElementById("dq-config-fields").innerHTML = _dqConfigFields(e.target.value, {});
    });
    document.getElementById("dq-cancel").addEventListener("click", () => { area.innerHTML = ""; });
    document.getElementById("dq-save").addEventListener("click", async e => {
        const saveButton = e.currentTarget;
        const type = document.getElementById("dq-type").value;
        const body = {
            name: document.getElementById("dq-name").value.trim(),
            source_id: Number(document.getElementById("dq-source").value),
            type,
            severity: document.getElementById("dq-severity").value,
            enabled: check ? check.enabled : true,
            config: _dqCollectConfig(type),
        };
        if (!body.name) { toast("Check name is required"); return; }
        saveButton.disabled = true;
        saveButton.textContent = check ? "Saving changes..." : "Creating check...";
        try {
            if (check) await apiPatch(`/api/data-quality/checks/${check.id}`, body);
            else await apiPostJson("/api/data-quality/checks", body);
            toast(check ? "Check updated" : "Check created");
            await navigate("dataquality");
        } catch (err) {
            toast("Could not save check: " + err.message);
            saveButton.disabled = false;
            saveButton.textContent = check ? "Save changes" : "Create check";
        }
    });
    area.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function bindDataQualityPage() {
    document.getElementById("btn-dq-new")?.addEventListener("click", () => _showDqForm());
    document.getElementById("btn-dq-run-all")?.addEventListener("click", async e => {
        const button = e.currentTarget;
        button.disabled = true; button.textContent = "Running...";
        try {
            const result = await apiPost("/api/data-quality/run");
            toast(`${result.pass || 0} passed, ${(result.fail || 0) + (result.error || 0)} need attention`);
            await navigate("dataquality");
        } catch (err) { toast("Checks failed: " + err.message); }
        finally { button.disabled = false; button.textContent = "Run all checks"; }
    });
    const app = document.getElementById("app");
    if (app && window._dqTableClickHandler) app.removeEventListener("click", window._dqTableClickHandler);
    window._dqTableClickHandler = async e => {
        const button = e.target.closest(".dq-edit, .dq-run, .dq-toggle");
        if (!button) return;
        if (button.classList.contains("dq-edit")) {
            const check = (window._dqChecks || []).find(c => c.id === Number(button.dataset.id));
            if (check) _showDqForm(check);
            return;
        }
        if (button.classList.contains("dq-run")) {
            button.disabled = true;
            try { await apiPost(`/api/data-quality/checks/${button.dataset.id}/run`); await navigate("dataquality"); }
            catch (err) { toast("Check failed: " + err.message); }
            return;
        }
        const enabled = button.dataset.enabled !== "1";
        button.disabled = true;
        try { await apiPatch(`/api/data-quality/checks/${button.dataset.id}`, { enabled }); await navigate("dataquality"); }
        catch (err) { button.disabled = false; toast("Could not update check: " + err.message); }
    };
    if (app) app.addEventListener("click", window._dqTableClickHandler);
}


// ── Email ──

function _emailFixLinks(alert) {
    const reportLinks = (alert.report_links || [])
        .filter(r => r.powerbi_url)
        .map(r => `<a href="${esc(r.powerbi_url)}" target="_blank" rel="noopener">Power BI: ${esc(r.report_name)}</a>`);
    const sourceLinks = (alert.source_links || [])
        .filter(s => s.folder_path)
        .map(s => ({ ...s, label: s.link_label || "Source Folder" }))
        .map(s => s.href
            ? `<a href="${esc(s.href)}" target="_blank" rel="noopener">${esc(s.label)}: ${esc(s.source_name)}</a>`
            : `<span title="${esc(s.folder_path)}">${esc(s.label)}: ${esc(s.source_name)}</span>`);
    return [...reportLinks, ...sourceLinks];
}

function _emailNextAction(alert) {
    const assessment = alert.ai_assessment || {};
    if (alert.ai_analysis_enabled !== false && assessment.recommendation_title) {
        return assessment.recommendation_rationale
            ? `${assessment.recommendation_title} — ${assessment.recommendation_rationale}`
            : assessment.recommendation_title;
    }
    return alert.recommendation || alert.triage_cta || "Open the asset and investigate the issue.";
}

function _emailAiAssessmentText(alert) {
    const assessment = alert.ai_assessment || {};
    if (alert.ai_analysis_enabled === false) {
        return alert.ai_analysis_reason || "AI analysis is disabled in System > Settings > AI.";
    }
    if (!alert.ai_assessment) {
        return "Pending or unavailable; the deterministic Alert remains active and email delivery is not blocked.";
    }
    const label = String(assessment.assessment || "uncertain").replaceAll("_", " ")
        .replace(/\b\w/g, char => char.toUpperCase());
    const confidence = String(assessment.confidence || "low")
        .replace(/\b\w/g, char => char.toUpperCase());
    const action = _emailNextAction(alert);
    return `${label} (${confidence} confidence). What happened: ${assessment.conclusion || "No conclusion returned."} Impact: ${assessment.impact || "The downstream impact is not recorded."} Suggested action: ${action}`;
}

function _emailAlertLine(alert) {
    const views = Number(alert.impact_views_30d || 0).toLocaleString();
    const degradedSince = formatDateOnly(alert.degraded_since || alert.created_at);
    const nextAction = _emailNextAction(alert);
    const assessment = _emailAiAssessmentText(alert);
    const assessmentLabel = alert.ai_assessment?.provider_mode === "qwen"
        ? "AI assessment"
        : alert.ai_assessment?.provider_mode === "mock"
            ? "Deterministic preview"
            : "Automated assessment";
    const assessmentHtml = alert.ai_analysis_enabled === false
        ? ""
        : `<div class="email-ai-assessment"><strong>${esc(assessmentLabel)}:</strong> ${esc(assessment)}</div>`;
    const links = _emailFixLinks(alert).slice(0, 3).join("");
    return `<tr>
        <td><span class="email-artifact email-artifact-${esc(alert.artifact_kind || "data")}">${esc(alert.artifact_label || "Data")}</span></td>
        <td>
            <div class="email-alert-title"><strong>${esc(alert.issue_label || alert.type)}</strong></div>
            <div>${esc(alert.asset_name || "Unknown asset")}</div>
            ${alert.pbi_refresh_error ? `<div class="email-refresh-error"><strong>PBI Refresh Error:</strong> ${esc(alert.pbi_refresh_error)}</div>` : ""}
            ${assessmentHtml}
            <div class="email-next-action"><strong>Next:</strong> ${esc(nextAction)}</div>
            ${links ? `<div class="email-fix-links">${links}</div>` : ""}
        </td>
        <td class="email-degraded-since">${esc(degradedSince)}</td>
        <td class="email-views">${esc(views)}</td>
    </tr>`;
}

async function renderEmail() {
    const [people, alertData, emailSchedules] = await Promise.all([
        api("/api/email/people"),
        api("/api/email/alert-summaries"),
        api("/api/email-schedules/people"),
    ]);
    const alertSummaries = alertData.summaries || [];
    // Settings > Email > Send emails. An older server does not say; it always sends.
    const sendingOn = alertData.sending_enabled !== false;
    const sendOffTitle = sendingOn ? "" : ` title="Sending email is turned off in System > Settings > Email"`;
    const aiAnalysis = alertData.ai_analysis || {
        enabled: true,
        state: "enabled",
        reason: null,
        mode: "qwen",
    };
    window._emailPeople = people;
    window._emailAlertSummaries = alertSummaries;
    window._emailAIAnalysis = aiAnalysis;
    window._emailSchedulesByPerson = new Map((emailSchedules || []).map(s => [String(s.person_id), s]));

    const biPeople = people.filter(p => p.role === "BI");
    const mappingRows = biPeople.map(p => {
        const schedule = window._emailSchedulesByPerson.get(String(p.id));
        const status = schedule?.enabled ? "Scheduled" : "Manual";
        return `
        <tr>
            <td>${esc(p.name)}</td>
            <td>
                <label class="email-all-alerts-toggle">
                    <input class="email-all-alerts-check" data-person-id="${p.id}" type="checkbox" ${p.include_all_alerts ? "checked" : ""}>
                    <span>Include all</span>
                </label>
            </td>
            <td>${p.pending_alert_count || 0}</td>
            <td><input class="email-map-input" data-person-id="${p.id}" type="email" value="${esc(p.email || "")}" placeholder="name@example.com"></td>
            <td>
                <div class="email-profile-actions">
                    <button class="btn-sm btn-outline email-save-person" data-person-id="${p.id}">Save</button>
                    <button type="button" class="btn-sm btn-outline email-schedule-person" data-person-id="${p.id}" onclick="event.stopPropagation(); window.openEmailScheduleModal && window.openEmailScheduleModal(${p.id})">Schedule</button>
                    <span class="email-schedule-status${schedule?.enabled ? " active" : ""}">${esc(status)}</span>
                </div>
            </td>
        </tr>
    `;
    }).join("");

    const alertCards = alertSummaries.length ? alertSummaries.map(s => {
        const missingEmail = !s.email;
        const aiEnabled = s.ai_analysis_enabled ?? aiAnalysis.enabled;
        const previewAlerts = (s.alerts || []).slice(0, 4).map(alert => _emailAlertLine({
            ...alert,
            ai_analysis_enabled: aiEnabled,
            ai_analysis_reason: aiAnalysis.reason,
        })).join("");
        return `
            <div class="email-summary-panel" data-owner="${esc(s.owner_name)}">
                <div class="email-summary-head">
                    <label class="email-summary-check">
                        <input type="checkbox" class="email-alert-owner-check" value="${esc(s.owner_name)}" ${missingEmail ? "disabled" : ""}>
                        <span>${esc(s.owner_name)}</span>
                    </label>
                    <span class="email-address">${missingEmail ? "No email mapped" : esc(s.email)}</span>
                </div>
                <div class="email-summary-meta">
                    <span>${s.alert_count} active alert${s.alert_count === 1 ? "" : "s"}</span>
                    ${s.include_all_alerts ? "<span>All alerts</span>" : ""}
                </div>
                <div class="email-task-preview-wrap">
                    <table class="email-task-preview">
                        <thead><tr><th>Artifact</th><th>Issue and name</th><th>Degraded since</th><th>Views</th></tr></thead>
                        <tbody>${previewAlerts}</tbody>
                    </table>
                </div>
                ${s.alerts.length > 4 ? `<div class="email-more">+${s.alerts.length - 4} more</div>` : ""}
                <div class="email-summary-actions">
                    <button class="btn-outline email-open-draft" data-owner="${esc(s.owner_name)}" ${missingEmail ? "disabled" : ""}>Open Draft</button>
                    <button class="btn-outline email-copy-summary" data-owner="${esc(s.owner_name)}">Copy Summary</button>
                    <button class="btn-outline email-server-draft" data-owner="${esc(s.owner_name)}" ${missingEmail ? "disabled" : ""}>Create Outlook Draft</button>
                    <button class="btn-outline btn-danger-outline email-server-send" data-owner="${esc(s.owner_name)}" ${missingEmail || !sendingOn ? "disabled" : ""}${sendOffTitle}>Send Now</button>
                </div>
            </div>
        `;
    }).join("") : '<div class="empty-state">No active alerts assigned to BI owners.</div>';

    const mappedCount = biPeople.filter(p => p.email).length;
    return `
        <div class="page-header">
            <h1>Email</h1>
            <span class="subtitle">Ranked Outlook alert summaries by owner</span>
        </div>
        <div class="email-layout">
            <section class="email-section">
                <div class="email-section-head">
                    <h2>Owner Email Mapping</h2>
                    <span>${mappedCount}/${biPeople.length} mapped</span>
                </div>
                ${biPeople.length ? `
                    <table class="email-map-table">
                        <thead><tr><th>BI Owner</th><th>Scope</th><th>Active Alerts</th><th>Email</th><th></th></tr></thead>
                        <tbody>${mappingRows}</tbody>
                    </table>
                ` : '<div class="empty-state">Add BI people under Users first.</div>'}
            </section>

            <section class="email-section">
                <div class="email-section-head">
                    <h2>Active Alert Summaries</h2>
                    <div class="email-bulk-actions">
                        <button class="btn-outline" id="email-alert-draft-selected">Create Drafts for Selected</button>
                        <button class="btn-outline btn-danger-outline" id="email-alert-send-selected" ${sendingOn ? "" : "disabled"}${sendOffTitle}>Send Selected Now</button>
                    </div>
                </div>
                <p class="email-ai-mode-note ${aiAnalysis.enabled ? "enabled" : "disabled"}">${aiAnalysis.enabled
                    ? `AI analysis is enabled in ${esc(_AI_MODE_LABELS[aiAnalysis.mode] || aiAnalysis.mode)} mode. Current assessments are included when available.`
                    : `${esc(aiAnalysis.reason || "AI analysis is disabled in System > Settings > AI.")} Outlook summaries use deterministic Alert facts and next steps.`}</p>
                ${sendingOn ? "" : `<p class="email-sending-off" role="status"><strong>Sending email is off.</strong> Metronome emails nobody until it is turned back on in <a href="#settings/email">System &gt; Settings &gt; Email</a>. Outlook drafts can still be created.</p>`}
                <p class="email-send-note">Nothing is selected by default. Review the ranked preview, select recipients, then create ${sendingOn ? "drafts or send" : "drafts"}.</p>
                <div class="email-summary-list">${alertCards}</div>
            </section>
        </div>
    `;
}

function _emailSelectedOwners(fallbackOwner) {
    if (fallbackOwner) return [fallbackOwner];
    return Array.from(document.querySelectorAll(".email-alert-owner-check:checked")).map(i => i.value);
}

function _emailFindSummary(owner) {
    return (window._emailAlertSummaries || []).find(s => s.owner_name === owner);
}

async function _emailLaunchServer(mode, owner) {
    const ownerNames = _emailSelectedOwners(owner);
    if (ownerNames.length === 0) { toast("Select at least one owner with an email"); return; }
    const summaries = ownerNames.map(_emailFindSummary).filter(Boolean);
    if (mode === "send") {
        const recipients = summaries.map(s => `- ${s.owner_name} <${s.email}>: ${s.alert_count} alert${s.alert_count === 1 ? "" : "s"}`).join("\n");
        if (!confirm(`Send ${summaries.length} alert summary email${summaries.length === 1 ? "" : "s"} through Outlook now?\n\nRecipients:\n${recipients}\n\nThis action sends immediately.`)) return;
    }
    try {
        const result = await apiPostJson("/api/email/send-alert-summaries", { mode, owner_names: ownerNames });
        toast(`${mode === "send" ? "Send" : "Draft"} launched for ${result.count} owner${result.count === 1 ? "" : "s"}`);
    } catch (err) {
        toast("Outlook email failed: " + err.message);
    }
}

function bindEmailPage() {
    bindEmailProfileSchedules();

    document.querySelectorAll(".email-save-person").forEach(btn => {
        btn.addEventListener("click", async () => {
            const personId = btn.dataset.personId;
            const input = document.querySelector(`.email-map-input[data-person-id="${personId}"]`);
            const allAlertsInput = document.querySelector(`.email-all-alerts-check[data-person-id="${personId}"]`);
            btn.disabled = true;
            try {
                await apiPatch(`/api/email/people/${personId}`, {
                    email: input.value.trim() || null,
                    include_all_alerts: !!allAlertsInput?.checked,
                });
                toast("Email settings saved");
                await navigate("email");
            } catch (err) {
                btn.disabled = false;
                toast("Failed to save email: " + err.message);
            }
        });
    });

    document.querySelectorAll(".email-open-draft").forEach(btn => {
        btn.addEventListener("click", () => {
            const summary = _emailFindSummary(btn.dataset.owner);
            if (!summary || !summary.email) { toast("Map an email first"); return; }
            window.location.href = summary.mailto;
        });
    });

    document.querySelectorAll(".email-copy-summary").forEach(btn => {
        btn.addEventListener("click", async () => {
            const summary = _emailFindSummary(btn.dataset.owner);
            if (!summary) return;
            try {
                await navigator.clipboard.writeText(summary.body_text);
                toast("Summary copied");
            } catch (_) {
                toast("Clipboard unavailable");
            }
        });
    });

    document.querySelectorAll(".email-server-draft").forEach(btn => {
        btn.addEventListener("click", () => _emailLaunchServer("draft", btn.dataset.owner));
    });
    document.querySelectorAll(".email-server-send").forEach(btn => {
        btn.addEventListener("click", () => _emailLaunchServer("send", btn.dataset.owner));
    });
    const alertDraftSelected = document.getElementById("email-alert-draft-selected");
    if (alertDraftSelected) alertDraftSelected.addEventListener("click", () => _emailLaunchServer("draft"));
    const alertSendSelected = document.getElementById("email-alert-send-selected");
    if (alertSendSelected) alertSendSelected.addEventListener("click", () => _emailLaunchServer("send"));
}


// ── Power BI email recurrences ──

function _recValidationDetail(item) {
    const location = (item?.loc || []).filter(part => part !== "body");
    const fieldLabels = {
        name: "Recurrence name",
        report_name: "Power BI report",
        embed_url: "Power BI embed URL",
        page_name: "Report page",
        visual_name: "Table visual",
        visual_type: "Visual type",
        owner_name: "Alert owner",
        recipients: "Recipients",
        group_column: "Subgroup column",
        subject_template: "Email subject",
        alert_message: "Alert message",
        send_time: "Send time",
        weekdays: "Weekdays",
        groups: "Subgroups",
        rules: "Row rules",
    };
    let label = "Recurrence configuration";
    if (location[0] === "groups" && Number.isInteger(location[1])) {
        const suffix = location[2] === "display_name" ? "name" : fieldLabels[location[2]] || location[2] || "configuration";
        label = `Subgroup ${Number(location[1]) + 1} ${suffix}`;
    } else if (location.length) {
        label = fieldLabels[location.at(-1)] || String(location.at(-1)).replaceAll("_", " ");
    }
    const message = String(item?.msg || item || "Invalid value").replace(/^Value error,\s*/i, "");
    return `${label}: ${message}`;
}

async function _recRequest(path, options = {}) {
    const headers = apiHeaders(options.body ? { "Content-Type": "application/json" } : {});
    const response = await fetch(path, { ...options, headers });
    let payload = null;
    try { payload = await response.json(); } catch (_) { payload = null; }
    if (!response.ok) {
        let detail = payload?.detail;
        if (Array.isArray(detail)) detail = detail.map(_recValidationDetail).join(" ");
        if (detail && typeof detail === "object") detail = JSON.stringify(detail);
        throw new Error(detail || `Request failed with status ${response.status}`);
    }
    return payload;
}

function _recDateTime(value) {
    if (!value) return "-";
    const parsed = parseAppTimestamp(value);
    if (Number.isNaN(parsed.getTime())) return value;
    return new Intl.DateTimeFormat(undefined, {
        timeZone: "Asia/Dubai",
        dateStyle: "medium",
        timeStyle: "short",
    }).format(parsed);
}

function _recScheduleText(item) {
    const time = item.send_time || "08:00";
    if (item.recurrence === "daily") return `Daily at ${time}`;
    if (item.recurrence === "weekdays") return `Weekdays at ${time}`;
    if (item.recurrence === "monthly") return `Monthly on day ${item.month_day || 1} at ${time}`;
    const days = (item.weekdays || []).map(day => day.slice(0, 3).replace(/^./, c => c.toUpperCase())).join(", ");
    return `${days || "Mon"} at ${time}`;
}

function _recStatusHtml(status) {
    const key = (status || "never run").toLowerCase();
    const success = ["sent", "drafted"].includes(key);
    const warning = ["no_rows", "not_sent", "running", "never run"].includes(key);
    const error = key === "failed";
    const label = key === "no_rows" ? "No matching rows" : key.replaceAll("_", " ");
    return `<span class="rec-status${success ? " success" : warning ? " warning" : error ? " error" : ""}">${esc(label)}</span>`;
}

// A run or preview whose export filled the row limit: the table was cut off.
// The limit is the one the server exported with, never a hardcoded number.
function _recExportLimitHtml(detail, exportedRows) {
    if (!detail?.export_limit_reached) return "";
    const limit = Number(detail.export_row_limit || exportedRows || 0).toLocaleString();
    const title = detail.warning || `The table was cut off at the Power BI export limit of ${limit} rows.`;
    return `<span class="rec-status warning" title="${esc(title)}">Table cut off at ${limit} rows</span>`;
}

function _recSourceText(item) {
    return [item.report_name, item.page_display_name || item.page_name, item.visual_title || item.visual_name]
        .filter(Boolean)
        .map(esc)
        .join(" / ");
}

async function renderRecurrences() {
    const [status, recurrences] = await Promise.all([
        _recRequest("/api/recurrences/status"),
        _recRequest("/api/recurrences"),
    ]);
    window._recurrenceStatus = status;
    window._recurrences = recurrences || [];
    const runtimeReady = status.cached_account && status.playwright_installed && status.edge_detected;
    const rows = window._recurrences.map(item => {
        const enabledGroups = (item.groups || []).filter(group => group.enabled).length;
        const deliveryLabel = item.delivery_mode === "single"
            ? "One recipient list"
            : `${enabledGroups} subgroup${enabledGroups === 1 ? "" : "s"}`;
        return `
            <tr data-recurrence-id="${item.id}">
                <td>
                    <span class="rec-name">${esc(item.name)}</span>
                    <span class="rec-meta">${item.enabled ? "Enabled" : "Paused"} - Owner: ${esc(item.owner_name || "Not assigned")}</span>
                </td>
                <td><div class="rec-source-path">${_recSourceText(item)}</div></td>
                <td>
                    <span class="rec-name">${deliveryLabel}</span>
                    <span class="rec-meta">${(item.rules || []).length} row rule${(item.rules || []).length === 1 ? "" : "s"}</span>
                </td>
                <td>
                    <span class="rec-name">${esc(_recScheduleText(item))}</span>
                    <span class="rec-meta">Next: ${esc(_recDateTime(item.next_run_at))}</span>
                </td>
                <td>
                    ${_recStatusHtml(item.last_status)}
                    <div class="rec-meta">${item.last_row_count ?? 0} rows - ${esc(_recDateTime(item.last_run_at))}</div>
                    ${item.last_error ? `<div class="rec-history-error">${esc(item.last_error)}</div>` : ""}
                </td>
                <td>
                    <div class="rec-row-actions">
                        <button class="btn-sm btn-outline rec-edit" data-id="${item.id}">Edit</button>
                        <button class="btn-sm btn-outline rec-draft" data-id="${item.id}">Create drafts</button>
                        <button class="btn-sm btn-outline btn-danger-outline rec-run" data-id="${item.id}">Run now</button>
                        <button class="btn-sm btn-outline rec-history" data-id="${item.id}">History</button>
                        <button class="btn-sm btn-outline rec-delete" data-id="${item.id}">Delete</button>
                    </div>
                </td>
            </tr>
            <tr class="rec-history-panel" id="rec-history-${item.id}" hidden>
                <td colspan="6"><div class="rec-loading">Loading run history...</div></td>
            </tr>
        `;
    }).join("");
    return `
        <div class="rec-page-header">
            <div class="page-header">
                <h1>Recurrences</h1>
                <span class="subtitle">Scheduled Outlook emails from live Power BI table visuals</span>
            </div>
            <div class="rec-page-actions">
                <button class="btn-new-task" id="rec-create">Create recurrence</button>
            </div>
        </div>
        <div class="rec-status-strip" aria-label="Recurrence runtime status">
            <span>Power BI: <strong>${status.cached_account ? "Cached account connected" : "Reconnect required"}</strong></span>
            <span>Visual export: <strong>${status.playwright_installed && status.edge_detected ? "Headless Edge ready" : "Setup required"}</strong></span>
            <span>Refresh gate: <strong>Latest refresh must succeed</strong></span>

            <span>Export limit: <strong>${Number(status.max_rows || 30000).toLocaleString()} rows</strong></span>
        </div>
        ${runtimeReady ? "" : `
            <div class="rec-runtime-warning" role="alert">
                Recurrences cannot export visuals yet. Connect the cached Power BI account, run the latest setup.ps1 so Playwright is installed, and confirm Microsoft Edge is installed for the Windows account running Metronome.
            </div>
        `}
        <section class="rec-list-section">
            <div class="rec-list-head">
                <h2>Saved recurrences</h2>
                <span>${window._recurrences.length} configured</span>
            </div>
            ${rows ? `
                <div class="rec-table-wrap">
                    <table class="rec-table">
                        <thead><tr><th>Name</th><th>Power BI source</th><th>Delivery</th><th>Schedule</th><th>Last run</th><th>Actions</th></tr></thead>
                        <tbody>${rows}</tbody>
                    </table>
                </div>
            ` : `
                <div class="rec-empty">
                    <strong>No recurrences configured</strong>
                    Create one to send Power BI table rows to one recipient list or separate subgroups on a schedule.
                    <div class="rec-page-actions" style="justify-content:center;margin-top:var(--space-md)">
                        <button class="btn-new-task" id="rec-create-empty">Create recurrence</button>
                    </div>
                </div>
            `}
        </section>
    `;
}

function _recBaseConfig(existing = null) {
    return {
        name: existing?.name || "",
        enabled: existing ? !!existing.enabled : true,
        workspace_id: existing?.workspace_id || "",
        workspace_name: existing?.workspace_name || "",
        report_id: existing?.report_id || "",
        report_name: existing?.report_name || "",
        report_url: existing?.report_url || null,
        embed_url: existing?.embed_url || "",
        dataset_id: existing?.dataset_id || null,
        page_name: existing?.page_name || "",
        page_display_name: existing?.page_display_name || "",
        visual_name: existing?.visual_name || "",
        visual_title: existing?.visual_title || "",
        visual_type: existing?.visual_type || "",
        owner_name: existing?.owner_name || "",
        delivery_mode: existing?.delivery_mode || "single",
        recipients: existing?.recipients || "",
        group_column: existing?.group_column || "",
        subject_template: existing?.subject_template || "{recurrence} ({row_count} rows)",
        alert_message: existing?.alert_message || "",
        recurrence: existing?.recurrence || "weekly",
        weekdays: [...(existing?.weekdays || ["monday"])],
        month_day: existing?.month_day || 1,
        send_time: existing?.send_time || "08:00",
        groups: (existing?.groups || []).map(group => ({
            match_value: group.match_value ?? "",
            display_name: group.display_name || group.match_value || "Group",
            recipients: group.recipients || "",
            enabled: group.enabled !== false,
        })),
        rules: (existing?.rules || []).map(rule => ({
            column_name: rule.column_name || "",
            operator: rule.operator || "gt",
            compare_value: rule.compare_value ?? "",
        })),
    };
}

async function _recOpenBuilder(existing = null) {
    const app = $("#app");
    app.innerHTML = '<div class="loading">Loading live Power BI reports...</div>';
    try {
        const reportPayload = await _recRequest("/api/recurrences/reports");
        const config = _recBaseConfig(existing);
        const reports = [...(reportPayload.reports || [])];
        if (existing && !reports.some(report => report.id === existing.report_id)) {
            reports.push({
                id: existing.report_id,
                name: existing.report_name,
                dataset_id: existing.dataset_id,
                web_url: existing.report_url,
                embed_url: existing.embed_url,
                owner_name: existing.owner_name,
                unavailable: true,
            });
        }
        if (!config.owner_name) {
            const selectedReport = reports.find(report => report.id === config.report_id);
            config.owner_name = selectedReport?.owner_name || "";
        }
        window._recBuilder = {
            id: existing?.id || null,
            step: 1,
            config,
            reports,
            people: [...(reportPayload.people || [])],
            workspace: reportPayload.workspace,
            pages: [],
            visuals: [],
            preview: null,
            loading: "",
            error: "",
        };
        _recRenderBuilder();
        window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (error) {
        app.innerHTML = `
            <div class="rec-empty">
                <strong>Power BI reports could not be loaded</strong>
                <div class="rec-inline-error">${esc(error.message)}</div>
                <div class="rec-page-actions" style="justify-content:center;margin-top:var(--space-md)">
                    <button class="btn-outline" id="rec-builder-return">Return to recurrences</button>
                </div>
            </div>`;
        $("#rec-builder-return")?.addEventListener("click", () => navigate("recurrences"));
    }
}

function _recBuilderSummary(state) {
    const config = state.config;
    const enabledGroups = config.groups.filter(group => group.enabled).length;
    const delivery = config.delivery_mode === "single"
        ? (config.recipients ? "One recipient list" : "Recipients not entered")
        : `${enabledGroups} subgroup${enabledGroups === 1 ? "" : "s"} enabled`;
    return `
        <aside class="rec-builder-summary" aria-label="Recurrence summary">
            <h2>Current configuration</h2>
            <dl class="rec-summary-list">
                <div><dt>Report</dt><dd>${esc(config.report_name || "Not selected")}</dd></div>
                <div><dt>Page</dt><dd>${esc(config.page_display_name || "Not selected")}</dd></div>
                <div><dt>Visual</dt><dd>${esc(config.visual_title || "Not selected")}</dd></div>
                <div><dt>Alert owner</dt><dd>${esc(config.owner_name || "Not assigned")}</dd></div>
                <div><dt>Preview</dt><dd>${state.preview ? `${state.preview.row_count.toLocaleString()} rows, ${state.preview.columns.length} columns` : "Not loaded"}</dd></div>
                <div><dt>Delivery</dt><dd>${esc(delivery)}</dd></div>
                <div><dt>Row rules</dt><dd>${config.rules.length}</dd></div>
                <div><dt>Alert message</dt><dd>${config.alert_message.trim() ? "Added" : "Not added"}</dd></div>
                <div><dt>Schedule</dt><dd>${esc(_recScheduleText(config))}</dd></div>
            </dl>
        </aside>`;
}

function _recStepButtons(step) {
    const labels = ["Report", "Page and visual", "Data rules", "Schedule"];
    return `<div class="rec-stepper" aria-label="Recurrence setup progress">${labels.map((label, index) => {
        const number = index + 1;
        const cls = number === step ? " current" : number < step ? " complete" : "";
        return `<div class="rec-step-button${cls}" ${number === step ? 'aria-current="step"' : ""}>
            <span class="rec-step-number">${number}</span><span>${label}</span>
        </div>`;
    }).join("")}</div>`;
}

function _recStepOne(state) {
    const options = state.reports.map(report => `
        <option value="${esc(report.id)}" ${report.id === state.config.report_id ? "selected" : ""}>
            ${esc(report.name)}${report.unavailable ? " (not in current workspace list)" : ""}
        </option>`).join("");
    return `
        <div class="rec-step-content">
            <h2>Choose a Power BI report</h2>
            <p class="rec-step-intro">This list comes directly from the Power BI workspace configured in Metronome. The saved account token remains on the server.</p>
            <div class="rec-form-grid">
                <label class="rec-field full">Report
                    <select id="rec-report-select">
                        <option value="">Select a report</option>
                        ${options}
                    </select>
                    <small>Workspace: ${esc(state.workspace?.name || state.config.workspace_name || "Configured workspace")}</small>
                </label>
            </div>
            <div class="rec-step-footer">
                <span class="rec-table-note">The report must remain accessible to the cached Power BI account.</span>
                <button class="btn-new-task" id="rec-next-report">Continue to pages</button>
            </div>
        </div>`;
}

function _recStepTwo(state) {
    const pageOptions = state.pages.map(page => `
        <option value="${esc(page.name)}" ${page.name === state.config.page_name ? "selected" : ""}>${esc(page.display_name)}</option>
    `).join("");
    const visualOptions = state.visuals.length ? state.visuals.map(visual => {
        const selectable = visual.is_table;
        return `
            <label class="rec-visual-option${selectable ? "" : " disabled"}">
                <input type="radio" name="rec-visual" value="${esc(visual.name)}" ${visual.name === state.config.visual_name ? "checked" : ""} ${selectable ? "" : "disabled"}>
                <span>
                    <span class="rec-visual-title">${esc(visual.title || "Untitled visual")}</span>
                    <span class="rec-visual-id">${esc(visual.name)}</span>
                </span>
                <span class="rec-status${selectable ? " success" : " warning"}">${selectable ? "Table" : esc(visual.type || "Unknown")}</span>
            </label>`;
    }).join("") : "";
    return `
        <div class="rec-step-content">
            <h2>Choose the page and table visual</h2>
            <p class="rec-step-intro">Metronome uses the technical page and visual identifiers. Moving, renaming, or changing the columns does not change the saved selection.</p>
            <div class="rec-form-grid">
                <label class="rec-field">Report page
                    <select id="rec-page-select">
                        <option value="">Select a page</option>
                        ${pageOptions}
                    </select>
                </label>
                <div class="rec-field">
                    <span>Live visuals</span>
                    <button class="btn-outline" id="rec-load-visuals" ${state.config.page_name ? "" : "disabled"}>Load page visuals</button>
                    <small>This usually takes 10-60 seconds.</small>
                </div>
            </div>
            ${visualOptions ? `<div class="rec-config-section"><h3>Table visuals</h3><p>Select the exact visual that should drive the email.</p><div class="rec-visual-list">${visualOptions}</div></div>` : ""}
            <div class="rec-step-footer">
                <button class="btn-outline" id="rec-back-page">Back to report</button>
                <button class="btn-new-task" id="rec-next-preview" ${state.config.visual_name ? "" : "disabled"}>Fetch data preview</button>
            </div>
        </div>`;
}

function _recPreviewTable(preview) {
    if (!preview?.columns?.length) return '<div class="rec-empty"><strong>The visual returned no columns</strong>Check the visual export settings in Power BI.</div>';
    const header = preview.columns.map(column => `<th>${esc(column)}</th>`).join("");
    const rows = (preview.rows || []).slice(0, 10).map(row => `<tr>${preview.columns.map(column => `<td>${esc(row[column] ?? "")}</td>`).join("")}</tr>`).join("");
    return `
        <div class="rec-preview-summary">
            <span><strong>${preview.row_count.toLocaleString()}</strong> exported rows</span>
            <span><strong>${preview.columns.length}</strong> columns</span>
            ${_recExportLimitHtml(preview, preview.row_count)}
        </div>
        <div class="rec-preview-wrap">
            <table class="rec-preview-table"><thead><tr>${header}</tr></thead><tbody>${rows}</tbody></table>
        </div>
        <p class="rec-table-note">Showing the first ${Math.min(10, preview.rows.length)} rows. Emails use all exported rows that match the saved rules.</p>`;
}

function _recStepThree(state) {
    const config = state.config;
    const preview = state.preview;
    const columnOptions = (preview?.columns || []).map(column => `<option value="${esc(column)}" ${column === config.group_column ? "selected" : ""}>${esc(column)}</option>`).join("");
    const groupRows = config.groups.map((group, index) => `
        <tr>
            <td><input class="rec-group-enabled" data-index="${index}" type="checkbox" ${group.enabled ? "checked" : ""} aria-label="Enable ${esc(group.display_name)}"></td>
            <td class="rec-group-value">${esc(group.match_value || "(Blank)")}</td>
            <td><input class="rec-group-name" data-index="${index}" type="text" value="${esc(group.display_name)}" maxlength="200" aria-label="Subgroup name"></td>
            <td><input class="rec-group-recipients" data-index="${index}" type="text" value="${esc(group.recipients)}" placeholder="name@example.com; team@example.com" aria-label="Subgroup recipients"></td>
        </tr>`).join("");
    const operatorOptions = [
        ["gt", "Above (>)"], ["gte", "At least (>=)"], ["lt", "Below (<)"], ["lte", "At most (<=)"],
        ["eq", "Equals"], ["ne", "Does not equal"], ["contains", "Contains"], ["not_contains", "Does not contain"],
        ["is_empty", "Is empty"], ["not_empty", "Is not empty"],
    ];
    const ruleRows = config.rules.map((rule, index) => {
        const noValue = ["is_empty", "not_empty"].includes(rule.operator);
        return `<div class="rec-rule-row" data-index="${index}">
            <select class="rec-rule-column" data-index="${index}" aria-label="Rule column">
                ${(preview?.columns || []).map(column => `<option value="${esc(column)}" ${column === rule.column_name ? "selected" : ""}>${esc(column)}</option>`).join("")}
            </select>
            <select class="rec-rule-operator" data-index="${index}" aria-label="Rule operator">
                ${operatorOptions.map(([value, label]) => `<option value="${value}" ${value === rule.operator ? "selected" : ""}>${label}</option>`).join("")}
            </select>
            <input class="rec-rule-value" data-index="${index}" type="text" value="${esc(rule.compare_value || "")}" placeholder="Threshold or value" aria-label="Rule comparison value" ${noValue ? "disabled" : ""}>
            <button class="btn-sm btn-outline rec-rule-remove" data-index="${index}">Remove rule</button>
        </div>`;
    }).join("");
    return `
        <div class="rec-step-content">
            <h2>Preview and define email rows</h2>
            <p class="rec-step-intro">Row rules are optional. Send all eligible rows to one recipient list, or split them into subgroup emails. If a required rule or subgroup column disappears, the run fails and sends nothing.</p>
            ${_recPreviewTable(preview)}
            <section class="rec-config-section">
                <h3>Email delivery</h3>
                <p>Choose whether this recurrence sends one email or a separate email for each subgroup value.</p>
                <label class="rec-field">Delivery method
                    <select id="rec-delivery-mode">
                        <option value="single" ${config.delivery_mode === "single" ? "selected" : ""}>One email with all eligible rows</option>
                        <option value="subgroups" ${config.delivery_mode === "subgroups" ? "selected" : ""}>Separate emails by subgroup</option>
                    </select>
                </label>
                ${config.delivery_mode === "single" ? `
                    <label class="rec-field" style="margin-top:var(--space-md)">Recipients
                        <input id="rec-single-recipients" type="text" value="${esc(config.recipients)}" placeholder="name@example.com; team@example.com">
                        <small>All rows that pass the optional rules will be included in one email.</small>
                    </label>` : `
                    <div style="margin-top:var(--space-md)">
                        <label class="rec-field">Subgroup column
                            <select id="rec-group-column"><option value="">Select a column</option>${columnOptions}</select>
                        </label>
                        ${config.group_column ? `
                            <div class="rec-groups-wrap" style="margin-top:var(--space-md)">
                                <table class="rec-groups-table">
                                    <thead><tr><th>Send</th><th>Column value</th><th>Email group name</th><th>Recipients</th></tr></thead>
                                    <tbody>${groupRows}</tbody>
                                </table>
                            </div>` : ""}
                    </div>`}
            </section>
            <section class="rec-config-section">
                <h3>Row rules</h3>
                <p>All configured rules are combined. Only rows matching every rule are eligible for email.</p>
                <div class="rec-rules-list">${ruleRows || '<div class="rec-table-note">No row rules. Every exported row is eligible.</div>'}</div>
                <button class="btn-outline" id="rec-add-rule" style="margin-top:var(--space-md)">Add row rule</button>
            </section>
            <div class="rec-step-footer">
                <button class="btn-outline" id="rec-back-visual">Back to visual</button>
                <button class="btn-new-task" id="rec-next-schedule">Continue to schedule</button>
            </div>
        </div>`;
}

function _recStepFour(state) {
    const config = state.config;
    const weekdayLabels = Object.entries({ monday: "Monday", tuesday: "Tuesday", wednesday: "Wednesday", thursday: "Thursday", friday: "Friday", saturday: "Saturday", sunday: "Sunday" });
    const knownOwner = state.people.some(person => person.name === config.owner_name);
    const ownerOptions = [
        ...(!knownOwner && config.owner_name ? [{ name: config.owner_name, email: null, unavailable: true }] : []),
        ...state.people,
    ].map(person => `
        <option value="${esc(person.name)}" ${person.name === config.owner_name ? "selected" : ""}>
            ${esc(person.name)}${person.email ? ` - ${esc(person.email)}` : " - email not mapped"}${person.unavailable ? " (unavailable)" : ""}
        </option>`).join("");
    return `
        <div class="rec-step-content">
            <h2>Name and schedule the recurrence</h2>
            <p class="rec-step-intro">Metronome checks due recurrences every minute . It sends only after the semantic model's latest refresh succeeds. If a send run fails, the alert owner receives the reason by email.</p>
            <div class="rec-form-grid">
                <label class="rec-field full">Recurrence name
                    <input id="rec-name" type="text" maxlength="200" value="${esc(config.name)}" placeholder="Weekly subsidiary exceptions">
                </label>
                <label class="rec-field full">Alert message
                    <textarea id="rec-alert-message" maxlength="2000" placeholder="Action required: Review these alerts and update the affected records before the next refresh.">${esc(config.alert_message)}</textarea>
                    <small>Optional. Shown in an information box above the results. Use it for definitions, key actions, warnings, ownership, or other context specific to this alert.</small>
                </label>
                <label class="rec-enable-row full"><input id="rec-enabled" type="checkbox" ${config.enabled ? "checked" : ""}> Enable scheduled sending after save</label>
                <label class="rec-field full">Alert owner
                    <select id="rec-owner">
                        <option value="">Select an owner</option>
                        ${ownerOptions}
                    </select>
                    <small>Defaults to the selected report owner. The owner's email comes from Users.</small>
                </label>
                <label class="rec-field full">Email subject
                    <input id="rec-subject" type="text" maxlength="500" value="${esc(config.subject_template)}">
                    <small>Available placeholders: {recurrence}, {group}, {row_count}, {report}, {date}</small>
                </label>
                <label class="rec-field">Frequency
                    <select id="rec-frequency">
                        <option value="daily" ${config.recurrence === "daily" ? "selected" : ""}>Daily</option>
                        <option value="weekly" ${config.recurrence === "weekly" ? "selected" : ""}>Weekly</option>
                        <option value="weekdays" ${config.recurrence === "weekdays" ? "selected" : ""}>Weekdays</option>
                        <option value="monthly" ${config.recurrence === "monthly" ? "selected" : ""}>Monthly</option>
                    </select>
                </label>
                <label class="rec-field">Send time
                    <input id="rec-send-time" type="time" value="${esc(config.send_time)}">

                </label>
                ${config.recurrence === "monthly" ? `
                    <label class="rec-field">Day of month
                        <input id="rec-month-day" type="number" min="1" max="31" value="${config.month_day || 1}">
                        <small>Short months use their final calendar day.</small>
                    </label>` : ""}
                ${config.recurrence === "weekly" ? `
                    <div class="rec-field full"><span>Send on</span>
                        <div class="rec-weekdays">${weekdayLabels.map(([value, label]) => `
                            <label class="rec-weekday"><input class="rec-weekday-input" type="checkbox" value="${value}" ${config.weekdays.includes(value) ? "checked" : ""}> ${label}</label>
                        `).join("")}</div>
                    </div>` : ""}
            </div>
            <div class="rec-step-footer">
                <button class="btn-outline" id="rec-back-rules">Back to data rules</button>
                <button class="btn-new-task" id="rec-save">${state.id ? "Save changes" : "Create recurrence"}</button>
            </div>
        </div>`;
}

function _recRenderBuilder() {
    const state = window._recBuilder;
    if (!state) return;
    const stepContent = state.step === 1 ? _recStepOne(state)
        : state.step === 2 ? _recStepTwo(state)
        : state.step === 3 ? _recStepThree(state)
        : _recStepFour(state);
    $("#app").innerHTML = `
        <div class="rec-builder-heading">
            <div><h1>${state.id ? "Edit recurrence" : "Create recurrence"}</h1><p>Configure one live Power BI table visual and its scheduled emails.</p></div>
            <button class="btn-outline" id="rec-close-builder">Close builder</button>
        </div>
        ${_recStepButtons(state.step)}
        ${state.error ? `<div class="rec-inline-error" role="alert" style="margin-bottom:var(--space-lg)">${esc(state.error)}</div>` : ""}
        ${state.loading ? `<div class="rec-loading" role="status" style="margin-bottom:var(--space-lg)"><strong>${esc(state.loading)}</strong><br>Keep this page open. Power BI visual operations usually take 10-60 seconds.</div>` : ""}
        <div class="rec-builder-shell">
            <main class="rec-builder-main">${stepContent}</main>
            ${_recBuilderSummary(state)}
        </div>`;
    _recBindBuilder();
}

function _recSelectedReport(state) {
    return state.reports.find(report => report.id === state.config.report_id) || null;
}

function _recMergeGroups(state, reset = false) {
    const column = state.config.group_column;
    const values = state.preview?.values?.[column] || [];
    const existing = new Map((reset ? [] : state.config.groups).map(group => [String(group.match_value).trim().toLowerCase(), group]));
    state.config.groups = values.map(value => {
        const found = existing.get(String(value).trim().toLowerCase());
        return found || {
            match_value: String(value),
            display_name: String(value).trim() || "Blank",
            recipients: "",
            enabled: true,
        };
    });
}

async function _recRunLoading(label, operation) {
    const state = window._recBuilder;
    state.loading = label;
    state.error = "";
    _recRenderBuilder();
    try {
        await operation();
        state.loading = "";
    } catch (error) {
        state.loading = "";
        state.error = error.message;
    }
    _recRenderBuilder();
}

function _recValidateDelivery(state) {
    if (state.config.delivery_mode === "single") {
        if (!state.config.recipients.trim()) return "Enter at least one recipient email address.";
    } else {
        if (!state.config.group_column) return "Choose a subgroup column or select one-email delivery.";
        const enabled = state.config.groups.filter(group => group.enabled);
        if (!enabled.length) return "Enable at least one subgroup or select one-email delivery.";
        for (const group of enabled) {
            if (!group.display_name.trim()) return `Enter a name for subgroup '${group.match_value || "(Blank)"}'.`;
            if (!group.recipients.trim()) return `Enter recipients for subgroup '${group.display_name}'.`;
        }
    }
    for (const rule of state.config.rules) {
        if (!["is_empty", "not_empty"].includes(rule.operator) && !String(rule.compare_value || "").trim()) {
            return `Enter a comparison value for the ${rule.column_name} rule.`;
        }
    }
    return "";
}

function _recPayload(state) {
    const config = state.config;
    return {
        name: config.name.trim(),
        enabled: !!config.enabled,
        workspace_id: config.workspace_id,
        workspace_name: config.workspace_name || null,
        report_id: config.report_id,
        report_name: config.report_name,
        report_url: config.report_url || null,
        embed_url: config.embed_url,
        dataset_id: config.dataset_id || null,
        page_name: config.page_name,
        page_display_name: config.page_display_name || null,
        visual_name: config.visual_name,
        visual_title: config.visual_title || null,
        visual_type: config.visual_type,
        owner_name: config.owner_name || null,
        delivery_mode: config.delivery_mode,
        recipients: config.delivery_mode === "single" ? config.recipients.trim() : null,
        group_column: config.delivery_mode === "subgroups" ? config.group_column : "",
        subject_template: config.subject_template.trim(),
        alert_message: config.alert_message.trim() || null,
        recurrence: config.recurrence,
        weekdays: config.weekdays,
        month_day: config.recurrence === "monthly" ? Number(config.month_day || 1) : null,
        send_time: config.send_time,
        groups: (config.delivery_mode === "subgroups" ? config.groups : []).map(group => ({
            match_value: String(group.match_value),
            display_name: group.display_name.trim(),
            recipients: group.recipients.trim(),
            enabled: !!group.enabled,
        })),
        rules: config.rules.map(rule => ({
            column_name: rule.column_name,
            operator: rule.operator,
            compare_value: ["is_empty", "not_empty"].includes(rule.operator) ? null : String(rule.compare_value || "").trim(),
        })),
    };
}

function _recBindBuilder() {
    const state = window._recBuilder;
    $("#rec-close-builder")?.addEventListener("click", () => {
        if (confirm("Close the recurrence builder? Unsaved changes will be lost.")) {
            window._recBuilder = null;
            navigate("recurrences");
        }
    });
    $("#rec-report-select")?.addEventListener("change", event => {
        const report = state.reports.find(item => item.id === event.target.value);
        state.config.report_id = report?.id || "";
        state.config.report_name = report?.name || "";
        state.config.report_url = report?.web_url || null;
        state.config.embed_url = report?.embed_url || "";
        state.config.dataset_id = report?.dataset_id || null;
        state.config.workspace_id = state.workspace?.id || state.config.workspace_id;
        state.config.workspace_name = state.workspace?.name || state.config.workspace_name;
        state.config.page_name = "";
        state.config.page_display_name = "";
        state.config.visual_name = "";
        state.config.visual_title = "";
        state.config.visual_type = "";
        state.config.owner_name = report?.owner_name || "";
        state.pages = [];
        state.visuals = [];
        state.preview = null;
    });
    $("#rec-next-report")?.addEventListener("click", async () => {
        if (!state.config.report_id) { state.error = "Choose a Power BI report."; _recRenderBuilder(); return; }
        await _recRunLoading("Loading report pages...", async () => {
            const data = await _recRequest(`/api/recurrences/reports/${encodeURIComponent(state.config.report_id)}/pages?workspace_id=${encodeURIComponent(state.config.workspace_id)}`);
            state.pages = data.pages || [];
            if (!state.pages.some(page => page.name === state.config.page_name)) {
                state.config.page_name = "";
                state.config.page_display_name = "";
            }
            state.step = 2;
        });
    });
    $("#rec-back-page")?.addEventListener("click", () => { state.step = 1; state.error = ""; _recRenderBuilder(); });
    $("#rec-page-select")?.addEventListener("change", event => {
        const page = state.pages.find(item => item.name === event.target.value);
        state.config.page_name = page?.name || "";
        state.config.page_display_name = page?.display_name || "";
        state.config.visual_name = "";
        state.config.visual_title = "";
        state.config.visual_type = "";
        state.visuals = [];
        state.preview = null;
        _recRenderBuilder();
    });
    $("#rec-load-visuals")?.addEventListener("click", async () => {
        if (!state.config.page_name) return;
        await _recRunLoading("Loading live table visuals...", async () => {
            const data = await _recRequest("/api/recurrences/visuals/discover", {
                method: "POST",
                body: JSON.stringify({ report_id: state.config.report_id, embed_url: state.config.embed_url, page_name: state.config.page_name }),
            });
            state.visuals = data.visuals || [];
            const selectedVisual = state.visuals.find(
                visual => visual.name === state.config.visual_name && visual.is_table
            );
            if (!selectedVisual) {
                state.config.visual_name = "";
                state.config.visual_title = "";
                state.config.visual_type = "";
            } else {
                state.config.visual_title = selectedVisual.title || "";
                state.config.visual_type = selectedVisual.type || state.config.visual_type;
            }
        });
    });
    document.querySelectorAll('input[name="rec-visual"]').forEach(input => input.addEventListener("change", () => {
        const visual = state.visuals.find(item => item.name === input.value);
        state.config.visual_name = visual?.name || "";
        state.config.visual_title = visual?.title || "";
        state.config.visual_type = visual?.type || "";
        _recRenderBuilder();
    }));
    $("#rec-next-preview")?.addEventListener("click", async () => {
        if (!state.config.visual_name) return;
        await _recRunLoading("Exporting a live data preview...", async () => {
            state.preview = await _recRequest("/api/recurrences/preview", {
                method: "POST",
                body: JSON.stringify({
                    report_id: state.config.report_id,
                    embed_url: state.config.embed_url,
                    page_name: state.config.page_name,
                    visual_name: state.config.visual_name,
                    workspace_id: state.config.workspace_id,
                    dataset_id: state.config.dataset_id,
                }),
            });
            if (state.preview.visual?.title) {
                state.config.visual_title = state.preview.visual.title;
                state.config.visual_type = state.preview.visual.type || state.config.visual_type;
            }
            if (!state.preview.columns.includes(state.config.group_column)) {
                state.config.group_column = "";
                state.config.groups = [];
            } else {
                _recMergeGroups(state);
            }
            state.config.rules = state.config.rules.filter(rule => state.preview.columns.includes(rule.column_name));
            state.step = 3;
        });
    });
    $("#rec-back-visual")?.addEventListener("click", () => { state.step = 2; state.error = ""; _recRenderBuilder(); });
    $("#rec-delivery-mode")?.addEventListener("change", event => {
        state.config.delivery_mode = event.target.value;
        state.error = "";
        _recRenderBuilder();
    });
    $("#rec-single-recipients")?.addEventListener("input", event => {
        state.config.recipients = event.target.value;
    });
    $("#rec-group-column")?.addEventListener("change", event => {
        const changed = state.config.group_column !== event.target.value;
        state.config.group_column = event.target.value;
        _recMergeGroups(state, changed);
        _recRenderBuilder();
    });
    document.querySelectorAll(".rec-group-enabled").forEach(input => input.addEventListener("change", () => {
        state.config.groups[Number(input.dataset.index)].enabled = input.checked;
    }));
    document.querySelectorAll(".rec-group-name").forEach(input => input.addEventListener("input", () => {
        state.config.groups[Number(input.dataset.index)].display_name = input.value;
    }));
    document.querySelectorAll(".rec-group-recipients").forEach(input => input.addEventListener("input", () => {
        state.config.groups[Number(input.dataset.index)].recipients = input.value;
    }));
    $("#rec-add-rule")?.addEventListener("click", () => {
        const firstColumn = state.preview?.columns?.[0] || "";
        state.config.rules.push({ column_name: firstColumn, operator: "gt", compare_value: "" });
        _recRenderBuilder();
    });
    document.querySelectorAll(".rec-rule-column").forEach(input => input.addEventListener("change", () => {
        state.config.rules[Number(input.dataset.index)].column_name = input.value;
    }));
    document.querySelectorAll(".rec-rule-operator").forEach(input => input.addEventListener("change", () => {
        const rule = state.config.rules[Number(input.dataset.index)];
        rule.operator = input.value;
        if (["is_empty", "not_empty"].includes(rule.operator)) rule.compare_value = "";
        _recRenderBuilder();
    }));
    document.querySelectorAll(".rec-rule-value").forEach(input => input.addEventListener("input", () => {
        state.config.rules[Number(input.dataset.index)].compare_value = input.value;
    }));
    document.querySelectorAll(".rec-rule-remove").forEach(button => button.addEventListener("click", () => {
        state.config.rules.splice(Number(button.dataset.index), 1);
        _recRenderBuilder();
    }));
    $("#rec-next-schedule")?.addEventListener("click", () => {
        const error = _recValidateDelivery(state);
        if (error) { state.error = error; _recRenderBuilder(); return; }
        state.error = "";
        state.step = 4;
        _recRenderBuilder();
    });
    $("#rec-back-rules")?.addEventListener("click", () => { state.step = 3; state.error = ""; _recRenderBuilder(); });
    $("#rec-name")?.addEventListener("input", event => { state.config.name = event.target.value; });
    $("#rec-owner")?.addEventListener("change", event => { state.config.owner_name = event.target.value; });
    $("#rec-enabled")?.addEventListener("change", event => { state.config.enabled = event.target.checked; });
    $("#rec-subject")?.addEventListener("input", event => { state.config.subject_template = event.target.value; });
    $("#rec-alert-message")?.addEventListener("input", event => { state.config.alert_message = event.target.value; });
    $("#rec-send-time")?.addEventListener("change", event => { state.config.send_time = event.target.value; });
    $("#rec-month-day")?.addEventListener("input", event => { state.config.month_day = Number(event.target.value || 1); });
    $("#rec-frequency")?.addEventListener("change", event => {
        state.config.recurrence = event.target.value;
        if (state.config.recurrence === "weekly" && !state.config.weekdays.length) state.config.weekdays = ["monday"];
        _recRenderBuilder();
    });
    document.querySelectorAll(".rec-weekday-input").forEach(input => input.addEventListener("change", () => {
        state.config.weekdays = [...document.querySelectorAll(".rec-weekday-input:checked")].map(item => item.value);
    }));
    $("#rec-save")?.addEventListener("click", async () => {
        if (!state.config.name.trim()) { state.error = "Enter a recurrence name."; _recRenderBuilder(); return; }
        if (!state.config.owner_name) { state.error = "Choose an alert owner."; _recRenderBuilder(); return; }
        const alertOwner = state.people.find(person => person.name === state.config.owner_name);
        if (!alertOwner?.email) {
            state.error = `Alert owner '${state.config.owner_name}' needs an email in Users.`;
            _recRenderBuilder();
            return;
        }
        if (!state.config.subject_template.trim()) { state.error = "Enter an email subject."; _recRenderBuilder(); return; }
        if (state.config.recurrence === "weekly" && !state.config.weekdays.length) { state.error = "Choose at least one weekday."; _recRenderBuilder(); return; }
        const deliveryError = _recValidateDelivery(state);
        if (deliveryError) { state.error = deliveryError; _recRenderBuilder(); return; }
        await _recRunLoading(state.id ? "Saving recurrence changes..." : "Creating recurrence...", async () => {
            const method = state.id ? "PUT" : "POST";
            const path = state.id ? `/api/recurrences/${state.id}` : "/api/recurrences";
            await _recRequest(path, { method, body: JSON.stringify(_recPayload(state)) });
            toast(state.id ? "Recurrence saved" : "Recurrence created");
            window._recBuilder = null;
            await navigate("recurrences");
        });
    });
}

async function _recLoadHistory(id, row) {
    try {
        const runs = await _recRequest(`/api/recurrences/${id}/runs`);
        if (!runs.length) {
            row.querySelector("td").innerHTML = '<div class="rec-empty"><strong>No run history yet</strong>Use Create drafts or Run now to test this recurrence.</div>';
            return;
        }
        const body = runs.map(run => `
            <tr>
                <td>${_recStatusHtml(run.status)} ${_recExportLimitHtml(run.detail, run.exported_rows)}</td>
                <td>${esc(run.trigger_type)}</td>
                <td>${esc(_recDateTime(run.started_at))}</td>
                <td>${Number(run.exported_rows || 0).toLocaleString()}</td>
                <td>${Number(run.matched_rows || 0).toLocaleString()}</td>
                <td>${Number(run.email_count || 0).toLocaleString()}</td>
                <td class="rec-history-error">${esc(run.error || "")}</td>
            </tr>`).join("");
        row.querySelector("td").innerHTML = `<div class="rec-history-wrap"><table class="rec-history-table"><thead><tr><th>Status</th><th>Trigger</th><th>Started</th><th>Exported</th><th>Matched</th><th>Emails</th><th>Error</th></tr></thead><tbody>${body}</tbody></table></div>`;
    } catch (error) {
        row.querySelector("td").innerHTML = `<div class="rec-inline-error">Run history could not be loaded. ${esc(error.message)}</div>`;
    }
}

function bindRecurrencesPage() {
    const create = () => _recOpenBuilder();
    $("#rec-create")?.addEventListener("click", create);
    $("#rec-create-empty")?.addEventListener("click", create);
    document.querySelectorAll(".rec-edit").forEach(button => button.addEventListener("click", () => {
        const item = (window._recurrences || []).find(value => String(value.id) === button.dataset.id);
        if (item) _recOpenBuilder(item);
    }));
    document.querySelectorAll(".rec-draft").forEach(button => button.addEventListener("click", async () => {
        button.disabled = true;
        try {
            const result = await _recRequest(`/api/recurrences/${button.dataset.id}/run`, { method: "POST", body: JSON.stringify({ mode: "draft" }) });
            toast(result.email_count ? `${result.email_count} Outlook draft${result.email_count === 1 ? "" : "s"} launched` : "No matching rows. No drafts created.");
            await navigate("recurrences");
        } catch (error) {
            button.disabled = false;
            toast("Draft test failed: " + error.message);
        }
    }));
    document.querySelectorAll(".rec-run").forEach(button => button.addEventListener("click", async () => {
        const item = (window._recurrences || []).find(value => String(value.id) === button.dataset.id);
        if (!item || !confirm(`Run '${item.name}' now and send all matching subgroup emails through Outlook?`)) return;
        button.disabled = true;
        try {
            const result = await _recRequest(`/api/recurrences/${button.dataset.id}/run`, { method: "POST", body: JSON.stringify({ mode: "send" }) });
            toast(result.status === "not_sent" ? result.reason
                : result.email_count ? `${result.email_count} email${result.email_count === 1 ? "" : "s"} launched through Outlook` : "No matching rows. No emails sent.");
            await navigate("recurrences");
        } catch (error) {
            button.disabled = false;
            toast("Recurrence failed: " + error.message);
        }
    }));
    document.querySelectorAll(".rec-delete").forEach(button => button.addEventListener("click", async () => {
        const item = (window._recurrences || []).find(value => String(value.id) === button.dataset.id);
        if (!item || !confirm(`Delete recurrence '${item.name}' and its run history? This cannot be undone.`)) return;
        try {
            await _recRequest(`/api/recurrences/${button.dataset.id}`, { method: "DELETE" });
            toast("Recurrence deleted");
            await navigate("recurrences");
        } catch (error) {
            toast("Delete failed: " + error.message);
        }
    }));
    document.querySelectorAll(".rec-history").forEach(button => button.addEventListener("click", async () => {
        const row = $(`#rec-history-${button.dataset.id}`);
        if (!row) return;
        row.hidden = !row.hidden;
        button.textContent = row.hidden ? "History" : "Hide history";
        if (!row.hidden && !row.dataset.loaded) {
            row.dataset.loaded = "1";
            await _recLoadHistory(button.dataset.id, row);
        }
    }));
}


// ── Full Export ──

async function renderExport() {
    return `
    <div class="page-header">
        <h1>Full Export</h1>
        <span class="subtitle">Select sections to export as markdown</span>
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:1rem;margin-bottom:1rem">
        <fieldset style="border:1px solid var(--border);border-radius:6px;padding:0.75rem 1rem;min-width:220px;flex:1">
            <legend style="font-weight:600;font-size:0.82rem;padding:0 0.4rem">PBI Reports</legend>
            <label style="display:block;margin:0.3rem 0;font-size:0.8rem;cursor:pointer">
                <input type="checkbox" class="export-opt" data-section="reports-overview" checked> Report overview (name, owner, status, frequency, pages, sources)
            </label>
            <label style="display:block;margin:0.3rem 0;font-size:0.8rem;cursor:pointer">
                <input type="checkbox" class="export-opt" data-section="visuals-fields"> Visuals and fields (visual -> table.field mapping per page)
            </label>
            <label style="display:block;margin:0.3rem 0;font-size:0.8rem;cursor:pointer">
                <input type="checkbox" class="export-opt" data-section="measures-dax"> Measures and DAX expressions
            </label>
            <label style="display:block;margin:0.3rem 0;font-size:0.8rem;cursor:pointer">
                <input type="checkbox" class="export-opt" data-section="columns"> Table columns (all columns per report table)
            </label>
        </fieldset>
        <fieldset style="border:1px solid var(--border);border-radius:6px;padding:0.75rem 1rem;min-width:220px;flex:1">
            <legend style="font-weight:600;font-size:0.82rem;padding:0 0.4rem">Data Sources</legend>
            <label style="display:block;margin:0.3rem 0;font-size:0.8rem;cursor:pointer">
                <input type="checkbox" class="export-opt" data-section="sources" checked> All sources (type, status, refresh, connections)
            </label>
            <label style="display:block;margin:0.3rem 0;font-size:0.8rem;cursor:pointer">
                <input type="checkbox" class="export-opt" data-section="lineage"> Lineage map (source -> report edges)
            </label>
        </fieldset>
        <fieldset style="border:1px solid var(--border);border-radius:6px;padding:0.75rem 1rem;min-width:220px;flex:1">
            <legend style="font-weight:600;font-size:0.82rem;padding:0 0.4rem">Diagnostics</legend>
            <label style="display:block;margin:0.3rem 0;font-size:0.8rem;cursor:pointer">
                <input type="checkbox" class="export-opt" data-section="diagnostic"> Diagnostic report (debugging info for troubleshooting)
            </label>
        </fieldset>
    </div>
    <div style="margin-bottom:0.75rem;display:flex;gap:0.5rem;align-items:center;flex-wrap:wrap">
        <button class="btn-export" id="btn-generate-export" style="float:none">Generate Export</button>
        <button class="btn-export" id="btn-copy-export" style="float:none;display:none">Copy to Clipboard</button>
        <button class="btn-outline" id="btn-select-all" style="font-size:0.78rem">Select all</button>
        <button class="btn-outline" id="btn-select-none" style="font-size:0.78rem">Select none</button>
        <span id="export-status" style="font-size:0.78rem;color:var(--text-dim)"></span>
    </div>
    <textarea id="export-output" readonly
        style="width:100%;min-height:500px;font-family:monospace;font-size:0.78rem;padding:0.75rem;
        background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:5px;
        resize:vertical;white-space:pre;tab-size:4;line-height:1.5"
        placeholder="Select sections above, then click 'Generate Export'."></textarea>
    `;
}

function bindExportPage() {
    const btnGenerate = document.getElementById("btn-generate-export");
    const btnCopy = document.getElementById("btn-copy-export");
    const textarea = document.getElementById("export-output");
    const status = document.getElementById("export-status");
    const btnAll = document.getElementById("btn-select-all");
    const btnNone = document.getElementById("btn-select-none");

    if (!btnGenerate) return;

    const checkboxes = () => document.querySelectorAll(".export-opt");

    btnAll.addEventListener("click", () => checkboxes().forEach(c => c.checked = true));
    btnNone.addEventListener("click", () => checkboxes().forEach(c => c.checked = false));

    function getSelected() {
        const s = new Set();
        checkboxes().forEach(c => { if (c.checked) s.add(c.dataset.section); });
        return s;
    }

    btnGenerate.addEventListener("click", async () => {
        const selected = getSelected();
        if (selected.size === 0) { toast("Select at least one section"); return; }

        btnGenerate.disabled = true;
        btnGenerate.textContent = "Fetching data...";
        status.textContent = "";
        btnCopy.style.display = "none";

        try {
            // Determine which API calls we need
            const needReports = selected.has("reports-overview") || selected.has("visuals-fields");
            const needSources = selected.has("sources");
            const needLineage = selected.has("lineage") || selected.has("reports-overview") || selected.has("sources");
            const needVisuals = selected.has("visuals-fields") || selected.has("reports-overview");
            const needMeasures = selected.has("measures-dax");
            const needColumns = selected.has("columns");
            const needDiagnostic = selected.has("diagnostic");

            // Fetch base data in parallel
            status.textContent = "Fetching base data...";
            const fetches = {};
            if (needReports) fetches.reports = api("/api/reports");
            if (needSources) fetches.sources = api("/api/sources");
            if (needLineage) fetches.edges = api("/api/lineage");
            if (needMeasures) fetches.measures = api("/api/reports/all-measures");
            if (needColumns) fetches.columns = api("/api/reports/all-columns");
            if (needDiagnostic) fetches.diagnostic = api("/api/scanner/diagnostic");

            const keys = Object.keys(fetches);
            const values = await Promise.all(Object.values(fetches));
            const data = {};
            keys.forEach((k, i) => data[k] = values[i]);

            const reports = data.reports || [];
            const sources = data.sources || [];
            const edges = data.edges || [];

            // Fetch visuals per report if needed
            let visualsMap = {};
            if (needVisuals && reports.length > 0) {
                status.textContent = `Fetching visuals for ${reports.length} reports...`;
                const promises = reports.map(r =>
                    api(`/api/reports/${r.id}/visuals`)
                        .then(v => { visualsMap[r.id] = v; })
                        .catch(() => { visualsMap[r.id] = []; })
                );
                await Promise.all(promises);
            }

            // Build lineage maps
            const reportSourceMap = {};
            const sourceReportMap = {};
            edges.forEach(e => {
                if (!reportSourceMap[e.report_id]) reportSourceMap[e.report_id] = [];
                if (!reportSourceMap[e.report_id].includes(e.source_name))
                    reportSourceMap[e.report_id].push(e.source_name);
                if (!sourceReportMap[e.source_id]) sourceReportMap[e.source_id] = [];
                if (!sourceReportMap[e.source_id].includes(e.report_name))
                    sourceReportMap[e.source_id].push(e.report_name);
            });

            // Build markdown
            status.textContent = "Building markdown...";
            const now = new Date();
            const dateStr = now.toLocaleDateString("en-GB", { timeZone: "Asia/Dubai", day: "2-digit", month: "short", year: "numeric" })
                + " " + now.toLocaleTimeString("en-GB", { timeZone: "Asia/Dubai", hour: "2-digit", minute: "2-digit" });

            const sections = [];
            let md = `# Data Governance Export\nGenerated: ${dateStr}\n`;
            md += `Sections: ${[...selected].join(", ")}\n\n`;

            // ── Reports Overview ──
            if (selected.has("reports-overview")) {
                md += `## Reports (${reports.length})\n\n`;
                for (const r of reports) {
                    md += `### ${r.name}\n`;
                    md += `- Owner: ${r.owner || "-"}\n`;
                    md += `- Business Owner: ${r.business_owner || "-"}\n`;
                    md += `- Status: ${r.status || "-"}\n`;
                    md += `- Frequency: ${r.frequency || "-"}\n`;
                    const srcNames = reportSourceMap[r.id] || [];
                    md += `- Sources: ${srcNames.length > 0 ? srcNames.join(", ") : "-"}\n`;
                    const pages = (visualsMap[r.id] || []).map(p => p.page_name).filter(Boolean);
                    md += `- Pages: ${pages.length > 0 ? pages.join(", ") : "-"}\n`;
                    md += `- Unused: ${r.unused_pct != null ? r.unused_pct + "%" : "-"}\n`;
                    md += "\n";
                }
                sections.push(`${reports.length} reports`);
            }

            // ── Visuals & Fields ──
            if (selected.has("visuals-fields")) {
                md += `## Visuals & Fields\n\n`;
                for (const r of reports) {
                    const rpages = visualsMap[r.id] || [];
                    if (rpages.length === 0) continue;
                    md += `### ${r.name}\n\n`;
                    for (const pg of rpages) {
                        md += `#### Page: ${pg.page_name}\n`;
                        for (const v of pg.visuals) {
                            const label = v.title ? `${v.visual_type} - "${v.title}"` : v.visual_type;
                            md += `- **${label}**\n`;
                            for (const f of v.fields) {
                                md += `  - ${f.table}.${f.field}\n`;
                            }
                        }
                        md += "\n";
                    }
                }
                const totalVisuals = reports.reduce((sum, r) =>
                    sum + (visualsMap[r.id] || []).reduce((s, p) => s + p.visuals.length, 0), 0);
                sections.push(`${totalVisuals} visuals`);
            }

            // ── Measures & DAX ──
            if (selected.has("measures-dax")) {
                const allMeasures = data.measures || [];
                md += `## Measures & DAX (${allMeasures.length})\n\n`;
                // Group by report
                const byReport = {};
                allMeasures.forEach(m => {
                    if (!byReport[m.report_name]) byReport[m.report_name] = {};
                    if (!byReport[m.report_name][m.table_name]) byReport[m.report_name][m.table_name] = [];
                    byReport[m.report_name][m.table_name].push(m);
                });
                for (const [rptName, tables] of Object.entries(byReport).sort()) {
                    md += `### ${rptName}\n\n`;
                    for (const [tblName, measures] of Object.entries(tables).sort()) {
                        md += `**Table: ${tblName}**\n\n`;
                        for (const m of measures) {
                            md += `\`${m.measure_name}\`\n`;
                            if (m.measure_dax) {
                                md += "```dax\n" + m.measure_dax + "\n```\n";
                            }
                            md += "\n";
                        }
                    }
                }
                sections.push(`${allMeasures.length} measures`);
            }

            // ── Table Columns ──
            if (selected.has("columns")) {
                const allCols = data.columns || [];
                md += `## Table Columns (${allCols.length})\n\n`;
                const byReport = {};
                allCols.forEach(c => {
                    if (!byReport[c.report_name]) byReport[c.report_name] = {};
                    if (!byReport[c.report_name][c.table_name]) byReport[c.report_name][c.table_name] = [];
                    byReport[c.report_name][c.table_name].push(c.column_name);
                });
                for (const [rptName, tables] of Object.entries(byReport).sort()) {
                    md += `### ${rptName}\n\n`;
                    for (const [tblName, cols] of Object.entries(tables).sort()) {
                        md += `**${tblName}:** ${cols.join(", ")}\n\n`;
                    }
                }
                sections.push(`${allCols.length} columns`);
            }

            // ── Data Sources ──
            if (selected.has("sources")) {
                md += `## Data Sources (${sources.length})\n\n`;
                // Group by type
                const byType = {};
                sources.forEach(s => {
                    const t = s.type || "unknown";
                    if (!byType[t]) byType[t] = [];
                    byType[t].push(s);
                });
                for (const [typeName, srcs] of Object.entries(byType).sort()) {
                    md += `### ${typeName} (${srcs.length})\n\n`;
                    for (const s of srcs) {
                        md += `**${s.name}**\n`;
                        md += `- Owner: ${s.owner || "-"}\n`;
                        md += `- Status: ${s.status || "-"}\n`;
                        md += `- Refresh: ${s.refresh_schedule || "-"}\n`;
                        md += `- Last Data: ${s.last_updated || "-"}\n`;
                        const rptNames = sourceReportMap[s.id] || [];
                        md += `- Reports: ${rptNames.length > 0 ? rptNames.join(", ") : "-"}\n`;
                        md += "\n";
                    }
                }
                sections.push(`${sources.length} sources`);
            }

            // ── Lineage ──
            if (selected.has("lineage")) {
                md += `## Lineage (${edges.length} edges)\n\n`;
                for (const e of edges) {
                    md += `- ${e.source_name} -> ${e.report_name}\n`;
                }
                md += "\n";
                sections.push(`${edges.length} edges`);
            }

            // ── Diagnostic Report ──
            if (selected.has("diagnostic")) {
                const d = data.diagnostic || {};
                md += `## Diagnostic Report\n\n`;

                // Environment
                md += `### Environment\n\n`;
                const env = d.environment || {};
                for (const [k, v] of Object.entries(env)) {
                    md += `- **${k}:** ${v}\n`;
                }
                md += "\n";

                // Row counts
                md += `### Table Row Counts\n\n`;
                md += `| Table | Rows |\n|-------|------|\n`;
                for (const [t, c] of Object.entries(d.row_counts || {})) {
                    md += `| ${t} | ${c} |\n`;
                }
                md += "\n";

                // Source type distribution
                md += `### Source Type Distribution\n\n`;
                for (const [t, c] of Object.entries(d.source_type_distribution || {})) {
                    md += `- ${t}: ${c}\n`;
                }
                md += "\n";

                // Probe status distribution
                md += `### Probe Status Distribution\n\n`;
                for (const [s, c] of Object.entries(d.probe_status_distribution || {})) {
                    md += `- ${s}: ${c}\n`;
                }
                md += "\n";

                // Sources with IP prefix
                const ipSrcs = d.sources_with_ip_prefix || [];
                md += `### Sources with IP Prefix Still in Name (${ipSrcs.length})\n\n`;
                if (ipSrcs.length > 0) {
                    for (const s of ipSrcs) md += `- [${s.id}] ${s.name}\n`;
                } else {
                    md += `None found (good).\n`;
                }
                md += "\n";

                // Potential duplicates
                const dups = d.potential_duplicate_sources || [];
                md += `### Potential Duplicate Sources (${dups.length})\n\n`;
                if (dups.length > 0) {
                    for (const d2 of dups) md += `- [${d2.id1}] ${d2.name1} <-> [${d2.id2}] ${d2.name2}\n`;
                } else {
                    md += `None found.\n`;
                }
                md += "\n";

                // Broken FK references
                const fks = d.broken_fk_references || {};
                md += `### Broken FK References\n\n`;
                for (const [table, rows] of Object.entries(fks)) {
                    md += `**${table}:** ${rows.length} broken\n`;
                    for (const r of rows.slice(0, 20)) {
                        md += `  - ${JSON.stringify(r)}\n`;
                    }
                    if (rows.length > 20) md += `  - ... and ${rows.length - 20} more\n`;
                }
                md += "\n";

                // All sources
                md += `### All Sources (${(d.sources || []).length})\n\n`;
                md += `| ID | Name | Type | Discovered By | Status | Reports | Dep From | Dep To |\n`;
                md += `|----|------|------|---------------|--------|---------|----------|--------|\n`;
                for (const s of (d.sources || [])) {
                    md += `| ${s.id} | ${s.name} | ${s.type} | ${s.discovered_by} | ${s.probe_status} | ${s.report_count} | ${s.dep_from_count} | ${s.dep_to_count} |\n`;
                }
                md += "\n";

                // Source dependencies
                const deps = d.source_dependencies || [];
                md += `### Source Dependencies (${deps.length})\n\n`;
                if (deps.length > 0) {
                    md += `| Source | Depends On | Discovered By |\n|--------|------------|---------------|\n`;
                    for (const dep of deps) {
                        md += `| ${dep.source_name || dep.source_id} | ${dep.depends_on_name || dep.depends_on_id} | ${dep.discovered_by} |\n`;
                    }
                }
                md += "\n";

                // Reports with no sources
                const noSrc = d.reports_with_no_sources || [];
                md += `### Reports with No Sources (${noSrc.length})\n\n`;
                for (const r of noSrc) md += `- [${r.id}] ${r.name}\n`;
                md += "\n";

                // Recent scans
                md += `### Recent Scan Runs\n\n`;
                for (const scan of (d.recent_scans || [])) {
                    md += `**Scan #${scan.id}** (${scan.status})\n`;
                    md += `- Started: ${scan.started_at || "-"}\n`;
                    md += `- Finished: ${scan.finished_at || "-"}\n`;
                    md += `- Reports: ${scan.reports_scanned}, Sources: ${scan.sources_found}, New: ${scan.new_sources}, Changed: ${scan.changed_queries}, Broken: ${scan.broken_refs}\n`;
                    if (scan.log) md += `- Log:\n\`\`\`\n${scan.log}\n\`\`\`\n`;
                    md += "\n";
                }

                sections.push("diagnostic");
            }

            textarea.value = md;
            btnCopy.style.display = "";
            status.textContent = `Done - ${sections.join(", ")}`;
        } catch (err) {
            status.textContent = "Error: " + err.message;
        } finally {
            btnGenerate.disabled = false;
            btnGenerate.textContent = "Generate Export";
        }
    });

    btnCopy.addEventListener("click", () => {
        if (!textarea.value) return;
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(textarea.value).then(() => {
                toast("Copied to clipboard");
            }).catch(() => {
                textarea.select();
                document.execCommand("copy");
                toast("Copied to clipboard");
            });
        } else {
            textarea.select();
            document.execCommand("copy");
            toast("Copied to clipboard");
        }
    });
}


// ── Documentation ──

const _DOC_STATUS_BADGE = { draft: "badge-yellow", published: "badge-green" };

async function renderDocumentation() {
    const showArchived = _isShowingArchived("documentation");
    const docs = await api("/api/documentation" + (showArchived ? "?include_archived=true" : ""));
    const active = docs.filter(d => !d.archived);

    const cols = [
        { key: "title", label: "Title", width: COL_W.xl, render: d => `<strong>${esc(d.title)}</strong>`, sortVal: d => d.title || "" },
        { key: "status", label: "Status", width: COL_W.sm, render: d => {
            const cls = _DOC_STATUS_BADGE[d.status] || "badge-muted";
            return `<span class="badge ${cls}">${esc(d.status || "draft")}</span>`;
        }, sortVal: d => d.status || "" },
        { key: "report_name", label: "Report", width: COL_W.lg, render: d => d.report_name ? esc(d.report_name) : '<span style="color:var(--text-dim)">Standalone</span>', sortVal: d => d.report_name || "" },
        { key: "business_cadence", label: "Cadence", width: COL_W.md, render: d => d.business_cadence ? esc(d.business_cadence) : '<span style="color:var(--text-dim)">-</span>', sortVal: d => d.business_cadence || "" },
        { key: "created_by", label: "Author", width: COL_W.md, render: d => d.created_by ? esc(d.created_by) : '<span style="color:var(--text-dim)">-</span>', sortVal: d => d.created_by || "" },
        { key: "linked_entities", label: "Links", width: COL_W.sm, render: d => `<span style="color:var(--text-muted)">${(d.linked_entities || []).length}</span>`, sortVal: d => (d.linked_entities || []).length },
        { key: "updated_at", label: "Updated", width: COL_W.md, render: d => d.updated_at ? `<span style="color:var(--text-muted)" title="${esc(d.updated_at)}">${timeAgo(d.updated_at)}</span>` : '<span style="color:var(--text-dim)">-</span>', sortVal: d => d.updated_at || "" },
        _archiveColDef("documentation"),
    ];

    return `
        <div class="page-header">
            <h1>Documentation</h1>
            <span class="subtitle">${active.length} pipeline doc${active.length !== 1 ? 's' : ''}</span>
            <button class="btn-outline" id="btn-doc-new" style="margin-left:0.5rem">+ New Documentation</button>
            ${_archiveToggleHtml("documentation")}
            <button class="btn-export" onclick="exportTableCSV('dt-documentation','documentation.csv')">Export CSV</button>
        </div>
        <div id="doc-form-area"></div>
        ${docs.length === 0
            ? '<div class="empty-state" style="margin-top:2rem">No documentation yet. Click <strong>+ New Documentation</strong> to document a pipeline.</div>'
            : dataTable("dt-documentation", cols, docs, { onRowClick: showDocDetail })
        }
    `;
}

function _renderMeasures(text) {
    if (!text) return "";
    // Split on double-newline to get individual measure blocks
    // Format from suggest endpoint: **MeasureName** (TableName)\nDAX_expression
    const blocks = text.split(/\n\n+/);
    return blocks.map(block => {
        const lines = block.trim().split("\n");
        if (!lines[0]) return "";
        // Check if first line matches **Name** (Table) pattern
        const headerMatch = lines[0].match(/^\*\*(.+?)\*\*\s*\((.+?)\)$/);
        if (headerMatch) {
            const name = headerMatch[1];
            const table = headerMatch[2];
            const dax = lines.slice(1).join("\n").trim();
            return `<div class="doc-measure-block">
                <div class="doc-measure-header"><strong>${esc(name)}</strong> <span class="doc-measure-table">${esc(table)}</span></div>
                ${dax ? `<pre class="doc-measure-dax">${esc(dax)}</pre>` : ''}
            </div>`;
        }
        // Fallback: just render as preformatted text
        return `<pre class="doc-measure-dax">${esc(block)}</pre>`;
    }).join("");
}

async function showDocDetail(doc) {
    const existing = $("#doc-detail");
    if (existing) {
        // Toggle: if clicking the same doc, just close
        if (existing.dataset.docId === String(doc.id)) { existing.remove(); return; }
        existing.remove();
    }

    const panel = document.createElement("div");
    panel.id = "doc-detail";
    panel.dataset.docId = doc.id;
    panel.className = "source-detail-panel";

    const statusCls = _DOC_STATUS_BADGE[doc.status] || "badge-muted";
    const linksHtml = (doc.linked_entities || []).map(le =>
        `<span class="task-link-chip">${esc(le.entity_type)}: ${esc(le.entity_name || "ID " + le.entity_id)}</span>`
    ).join("") || '<span style="color:var(--text-dim)">None</span>';

    // Parse technical_sources JSON if possible
    let sourcesTableHtml = '<span style="color:var(--text-dim)">-</span>';
    if (doc.technical_sources) {
        try {
            const srcs = JSON.parse(doc.technical_sources);
            if (Array.isArray(srcs) && srcs.length > 0) {
                sourcesTableHtml = `<table class="doc-sources-table">
                    <tr><th>Source</th><th>Type</th><th>Table</th><th>Upstream</th></tr>
                    ${srcs.map(s => `<tr><td>${esc(s.name || "")}</td><td>${esc(s.type || "")}</td><td>${esc(s.table || "")}</td><td>${esc(s.upstream || "")}</td></tr>`).join("")}
                </table>`;
            }
        } catch (_) {
            sourcesTableHtml = `<span style="color:var(--text);white-space:pre-wrap">${esc(doc.technical_sources)}</span>`;
        }
    }

    panel.innerHTML = `
        <div class="source-detail-header">
            <h2>${esc(doc.title)}</h2>
            <span class="badge ${statusCls}" style="margin-left:0.5rem">${esc(doc.status || "draft")}</span>
            <span style="flex:1"></span>
            <button class="btn-outline" id="btn-doc-edit" style="margin-right:0.25rem">Edit</button>
            <button class="btn-outline" id="btn-doc-delete" style="margin-right:0.25rem;color:var(--red)">Delete</button>
            <button class="btn-outline" id="btn-doc-print" style="margin-right:0.25rem">Print</button>
            <button class="btn-outline" id="btn-close-doc-detail">&times; Close</button>
        </div>

        <div class="doc-view-section">
            <h3>Business Context</h3>
            <div class="detail-grid">
                <div class="detail-item"><div class="detail-label">Report</div><span>${esc(doc.report_name || "Standalone")}</span></div>
                <div class="detail-item"><div class="detail-label">Cadence</div><span>${esc(doc.business_cadence || "-")}</span></div>
                <div class="detail-item"><div class="detail-label">Author</div><span>${esc(doc.created_by || "-")}</span></div>
                <div class="detail-item" style="grid-column:1/-1"><div class="detail-label">Purpose</div><div class="doc-text-block">${doc.business_purpose ? renderMd(doc.business_purpose) : '<span style="color:var(--text-dim)">Not documented</span>'}</div></div>
                <div class="detail-item" style="grid-column:1/-1"><div class="detail-label">Audience</div><div class="doc-text-block">${doc.business_audience ? renderMd(doc.business_audience) : '<span style="color:var(--text-dim)">Not documented</span>'}</div></div>
            </div>
        </div>

        <div class="doc-view-section">
            <h3>Technical Lineage</h3>
            <div id="doc-mermaid-container" class="doc-mermaid-container">
                ${doc.technical_lineage_mermaid
                    ? `<pre class="doc-mermaid-source" style="display:none">${esc(doc.technical_lineage_mermaid)}</pre><div class="doc-mermaid-render">Loading diagram...</div>`
                    : '<span style="color:var(--text-dim)">No lineage diagram</span>'}
            </div>
        </div>

        <div class="doc-view-section">
            <h3>Data Sources</h3>
            ${sourcesTableHtml}
        </div>

        <div class="doc-view-section">
            <h3>Key Formulas &amp; Transformations</h3>
            <div class="doc-text-block">${doc.technical_transformations ? _renderMeasures(doc.technical_transformations) : '<span style="color:var(--text-dim)">Not documented</span>'}</div>
        </div>

        ${doc.information_tab ? `<div class="doc-view-section">
            <h3>Information Tab</h3>
            <div class="doc-text-block" style="white-space:pre-wrap">${esc(doc.information_tab)}</div>
        </div>` : ''}

        ${doc.technical_known_issues ? `<div class="doc-view-section">
            <h3>Known Issues</h3>
            <div class="doc-text-block">${renderMd(doc.technical_known_issues)}</div>
        </div>` : ''}

        <div class="doc-view-section">
            <h3>Linked Entities</h3>
            <div>${linksHtml}</div>
        </div>

        <div style="margin-top:1rem;color:var(--text-dim);font-size:0.72rem">
            Created ${doc.created_at ? formatDate(doc.created_at) : "-"} | Updated ${doc.updated_at ? formatDate(doc.updated_at) : "-"}
        </div>
    `;

    $("#app").appendChild(panel);
    panel.scrollIntoView({ behavior: "smooth", block: "nearest" });

    // Render Mermaid diagram if present
    if (doc.technical_lineage_mermaid) {
        _renderDocMermaid(panel);
    }

    document.getElementById("btn-close-doc-detail").addEventListener("click", () => panel.remove());

    document.getElementById("btn-doc-delete").addEventListener("click", async () => {
        if (!confirm(`Delete documentation "${doc.title}"?`)) return;
        try {
            await apiDelete(`/api/documentation/${doc.id}`);
            toast("Documentation deleted");
            panel.remove();
            navigate("documentation");
        } catch (err) {
            toast("Delete failed: " + err.message);
        }
    });

    document.getElementById("btn-doc-edit").addEventListener("click", () => {
        panel.remove();
        _showDocEditForm(doc);
    });

    document.getElementById("btn-doc-print").addEventListener("click", () => {
        const printWin = window.open("", "_blank");
        printWin.document.write(`<html><head><title>${esc(doc.title)}</title>
            <style>body{font-family:system-ui,sans-serif;max-width:800px;margin:2rem auto;color:#222}
            h2{margin-bottom:0.5rem}h3{color:#555;border-bottom:1px solid #ddd;padding-bottom:0.25rem;margin-top:1.5rem}
            .badge{padding:0.15rem 0.5rem;border-radius:4px;font-size:0.75rem;background:#eee}
            table{border-collapse:collapse;width:100%;margin:0.5rem 0}th,td{border:1px solid #ddd;padding:0.35rem 0.5rem;text-align:left;font-size:0.82rem}
            th{background:#f5f5f5}pre{background:#f5f5f5;padding:0.75rem;border-radius:4px;overflow-x:auto;font-size:0.8rem}</style></head><body>`);
        printWin.document.write(panel.innerHTML);
        printWin.document.write("</body></html>");
        printWin.document.close();
        printWin.print();
    });
}

async function _renderDocMermaid(panel) {
    const container = panel.querySelector(".doc-mermaid-render");
    const source = panel.querySelector(".doc-mermaid-source");
    if (!container || !source) return;

    const code = source.textContent;
    if (!code.trim()) { container.innerHTML = '<span style="color:var(--text-dim)">Empty diagram</span>'; return; }

    // Load mermaid from CDN if not already loaded
    if (!window.mermaid) {
        try {
            await new Promise((resolve, reject) => {
                const script = document.createElement("script");
                script.src = "https://cdn.jsdelivr.net/npm/mermaid@10/dist/mermaid.min.js";
                script.onload = resolve;
                script.onerror = reject;
                document.head.appendChild(script);
            });
            window.mermaid.initialize({ startOnLoad: false, theme: document.body.classList.contains("dark") ? "dark" : "default" });
        } catch (_) {
            container.innerHTML = `<pre style="white-space:pre-wrap;font-size:0.8rem">${esc(code)}</pre>`;
            return;
        }
    }

    try {
        const id = "doc-mermaid-" + Date.now();
        const { svg } = await window.mermaid.render(id, code);
        container.innerHTML = svg;
    } catch (err) {
        container.innerHTML = `<pre style="white-space:pre-wrap;font-size:0.8rem">${esc(code)}</pre>
            <div style="color:var(--red);font-size:0.75rem;margin-top:0.25rem">Mermaid render error: ${esc(err.message || "")}</div>`;
    }
}

async function _renderDocForm(existing) {
    const opts = await api("/api/documentation/options");
    const d = existing || {};
    const isEdit = !!existing;

    const reportOptions = opts.reports.map(r =>
        `<option value="${r.id}"${d.report_id === r.id ? ' selected' : ''}>${esc(r.name)}</option>`
    ).join("");

    const statusOptions = opts.statuses.map(s =>
        `<option value="${s}"${(d.status || 'draft') === s ? ' selected' : ''}>${s.charAt(0).toUpperCase() + s.slice(1)}</option>`
    ).join("");

    const cadenceOptions = opts.cadences.map(c =>
        `<option value="${c}"${d.business_cadence === c ? ' selected' : ''}>${c}</option>`
    ).join("");

    const existingLinks = (d.linked_entities || []).map(le =>
        `<div class="task-link-row" data-entity-type="${esc(le.entity_type)}" data-entity-id="${le.entity_id}">
            <span class="task-link-badge">${esc(ENTITY_TYPE_LABELS[le.entity_type] || le.entity_type)}</span>
            <span class="task-link-name">${esc(le.entity_name || "ID " + le.entity_id)}</span>
            <button type="button" class="task-link-remove" title="Remove">&times;</button>
        </div>`
    ).join("");

    return `
        <div class="create-form" id="doc-form" style="margin-bottom:1.5rem">
            <h3 style="margin:0 0 0.75rem">${isEdit ? "Edit" : "New"} Documentation</h3>

            <div style="margin-bottom:0.75rem;padding:0.5rem;background:var(--bg-card);border:1px solid var(--border);border-radius:6px">
                <strong style="font-size:0.82rem">Basics</strong>
                <div class="create-fields" style="margin-top:0.5rem">
                    <div class="create-field"><label>Report (optional)</label>
                        <select id="doc-f-report"><option value="">Standalone</option>${reportOptions}</select>
                        ${!isEdit ? '<button class="btn-outline" id="doc-f-suggest" type="button" style="margin-top:0.25rem;font-size:0.72rem">Auto-fill from report</button>' : ''}
                    </div>
                    <div class="create-field"><label>Title *</label><input id="doc-f-title" value="${esc(d.title || "")}" required></div>
                    <div class="create-field"><label>Status</label><select id="doc-f-status">${statusOptions}</select></div>
                </div>
            </div>

            <div style="margin-bottom:0.75rem;padding:0.5rem;background:var(--bg-card);border:1px solid var(--border);border-radius:6px">
                <strong style="font-size:0.82rem">Business Context</strong>
                <div class="create-fields" style="margin-top:0.5rem">
                    <div class="create-field" style="grid-column:1/-1"><label>Purpose - Why does this report exist?</label><textarea id="doc-f-purpose" rows="3" style="width:100%">${esc(d.business_purpose || "")}</textarea></div>
                    <div class="create-field" style="grid-column:1/-1"><label>Audience - Who uses it and how?</label><textarea id="doc-f-audience" rows="2" style="width:100%">${esc(d.business_audience || "")}</textarea></div>
                    <div class="create-field"><label>Cadence</label><select id="doc-f-cadence"><option value="">-</option>${cadenceOptions}</select></div>
                </div>
            </div>

            <div style="margin-bottom:0.75rem;padding:0.5rem;background:var(--bg-card);border:1px solid var(--border);border-radius:6px">
                <strong style="font-size:0.82rem">Technical</strong>
                <div class="create-fields" style="margin-top:0.5rem">
                    <div class="create-field" style="grid-column:1/-1"><label>Lineage Diagram (Mermaid)</label><textarea id="doc-f-mermaid" rows="8" style="width:100%;font-family:monospace;font-size:0.78rem">${esc(d.technical_lineage_mermaid || "")}</textarea>
                        <button class="btn-outline" id="doc-f-preview-mermaid" type="button" style="margin-top:0.25rem;font-size:0.72rem">Preview Diagram</button>
                        <div id="doc-f-mermaid-preview" style="margin-top:0.5rem"></div>
                    </div>
                    <div class="create-field" style="grid-column:1/-1"><label>Data Sources (JSON or text)</label><textarea id="doc-f-sources" rows="4" style="width:100%;font-family:monospace;font-size:0.78rem">${esc(d.technical_sources || "")}</textarea></div>
                    <div class="create-field" style="grid-column:1/-1"><label>Key Formulas &amp; Transformations</label><textarea id="doc-f-transforms" rows="6" style="width:100%">${esc(d.technical_transformations || "")}</textarea></div>
                    <div class="create-field" style="grid-column:1/-1"><label>Known Issues</label><textarea id="doc-f-issues" rows="3" style="width:100%">${esc(d.technical_known_issues || "")}</textarea></div>
                </div>
            </div>

            <div style="margin-bottom:0.75rem;padding:0.5rem;background:var(--bg-card);border:1px solid var(--border);border-radius:6px">
                <strong style="font-size:0.82rem">Information Tab</strong>
                <div class="create-fields" style="margin-top:0.5rem">
                    <div class="create-field" style="grid-column:1/-1"><label>Paste PBI Information tab content here</label><textarea id="doc-f-info" rows="6" style="width:100%">${esc(d.information_tab || "")}</textarea></div>
                </div>
            </div>

            <div style="margin-bottom:0.75rem;padding:0.5rem;background:var(--bg-card);border:1px solid var(--border);border-radius:6px">
                <strong style="font-size:0.82rem">Linked Entities</strong>
                <div id="doc-links-list" class="task-links-list" style="margin-top:0.5rem">${existingLinks}</div>
                <div class="task-link-add-row" style="margin-top:0.25rem">
                    <select id="doc-link-type">
                        <option value="">Select type...</option>
                        ${Object.entries(LINKABLE_ENTITY_TYPE_LABELS).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}
                    </select>
                    <select id="doc-link-entity" disabled>
                        <option value="">Select entity...</option>
                    </select>
                    <button type="button" class="btn-outline" id="doc-link-add-btn" disabled>Add</button>
                </div>
            </div>

            <div style="margin-top:0.75rem;display:flex;gap:0.5rem">
                <button class="btn-outline" id="doc-f-save">${isEdit ? "Save Changes" : "Create Documentation"}</button>
                <button class="btn-outline" id="doc-f-cancel">Cancel</button>
            </div>
        </div>
    `;
}

function _collectDocFormData() {
    const title = document.getElementById("doc-f-title").value.trim();
    if (!title) { toast("Title is required"); return null; }

    const reportVal = document.getElementById("doc-f-report").value;

    // Collect linked entities from DOM
    const linked_entities = [];
    document.querySelectorAll("#doc-links-list .task-link-row").forEach(row => {
        linked_entities.push({
            entity_type: row.dataset.entityType,
            entity_id: parseInt(row.dataset.entityId),
        });
    });

    return {
        report_id: reportVal ? parseInt(reportVal) : null,
        title,
        status: document.getElementById("doc-f-status").value,
        business_purpose: document.getElementById("doc-f-purpose").value.trim() || null,
        business_audience: document.getElementById("doc-f-audience").value.trim() || null,
        business_cadence: document.getElementById("doc-f-cadence").value || null,
        technical_lineage_mermaid: document.getElementById("doc-f-mermaid").value.trim() || null,
        technical_sources: document.getElementById("doc-f-sources").value.trim() || null,
        technical_transformations: document.getElementById("doc-f-transforms").value.trim() || null,
        technical_known_issues: document.getElementById("doc-f-issues").value.trim() || null,
        information_tab: document.getElementById("doc-f-info").value.trim() || null,
        linked_entities,
    };
}

async function _bindDocFormEvents(opts) {
    // Entity linking (reuse task pattern)
    let linkableEntities = {};
    try { linkableEntities = await api("/api/tasks/linkable-entities"); } catch (_) {}

    const linkTypeSelect = document.getElementById("doc-link-type");
    const linkEntitySelect = document.getElementById("doc-link-entity");
    const linkAddBtn = document.getElementById("doc-link-add-btn");
    const linksList = document.getElementById("doc-links-list");

    if (linkTypeSelect) {
        linkTypeSelect.addEventListener("change", () => {
            const etype = linkTypeSelect.value;
            linkEntitySelect.innerHTML = '<option value="">Select entity...</option>';
            linkEntitySelect.disabled = !etype;
            linkAddBtn.disabled = true;
            if (etype && linkableEntities[etype]) {
                linkableEntities[etype].forEach(e => {
                    linkEntitySelect.insertAdjacentHTML("beforeend",
                        `<option value="${e.id}">${esc(e.name)}</option>`);
                });
            }
        });

        linkEntitySelect.addEventListener("change", () => {
            linkAddBtn.disabled = !linkEntitySelect.value;
        });

        linkAddBtn.addEventListener("click", () => {
            const etype = linkTypeSelect.value;
            const eid = parseInt(linkEntitySelect.value);
            if (!etype || !eid) return;
            const existingLink = linksList.querySelector(`[data-entity-type="${etype}"][data-entity-id="${eid}"]`);
            if (existingLink) { toast("Already linked"); return; }
            const ename = linkEntitySelect.options[linkEntitySelect.selectedIndex].text;
            linksList.insertAdjacentHTML("beforeend",
                `<div class="task-link-row" data-entity-type="${esc(etype)}" data-entity-id="${eid}">
                    <span class="task-link-badge">${esc(ENTITY_TYPE_LABELS[etype] || etype)}</span>
                    <span class="task-link-name">${esc(ename)}</span>
                    <button type="button" class="task-link-remove" title="Remove">&times;</button>
                </div>`);
            linkTypeSelect.value = "";
            linkEntitySelect.innerHTML = '<option value="">Select entity...</option>';
            linkEntitySelect.disabled = true;
            linkAddBtn.disabled = true;
        });

        linksList.addEventListener("click", (e) => {
            if (e.target.classList.contains("task-link-remove")) {
                e.target.closest(".task-link-row").remove();
            }
        });
    }

    // Auto-suggest button: pre-fill form from report data
    const suggestBtn = document.getElementById("doc-f-suggest");
    if (suggestBtn) {
        suggestBtn.addEventListener("click", async () => {
            const reportId = document.getElementById("doc-f-report").value;
            if (!reportId) { toast("Select a report first"); return; }
            suggestBtn.disabled = true;
            suggestBtn.textContent = "Loading...";
            try {
                const suggestion = await api(`/api/documentation/suggest/${reportId}`);
                if (suggestion.title && !document.getElementById("doc-f-title").value.trim()) {
                    document.getElementById("doc-f-title").value = suggestion.title;
                }
                if (suggestion.business_cadence) {
                    const cadSel = document.getElementById("doc-f-cadence");
                    for (const opt of cadSel.options) {
                        if (opt.value === suggestion.business_cadence) { opt.selected = true; break; }
                    }
                }
                if (suggestion.technical_lineage_mermaid) {
                    document.getElementById("doc-f-mermaid").value = suggestion.technical_lineage_mermaid;
                }
                if (suggestion.technical_sources) {
                    document.getElementById("doc-f-sources").value = suggestion.technical_sources;
                }
                if (suggestion.technical_transformations) {
                    document.getElementById("doc-f-transforms").value = suggestion.technical_transformations;
                }
                // Auto-add report as linked entity
                if (suggestion.linked_entities) {
                    suggestion.linked_entities.forEach(le => {
                        const exists = linksList.querySelector(`[data-entity-type="${le.entity_type}"][data-entity-id="${le.entity_id}"]`);
                        if (!exists) {
                            const rptName = opts.reports.find(r => r.id === le.entity_id)?.name || "ID " + le.entity_id;
                            linksList.insertAdjacentHTML("beforeend",
                                `<div class="task-link-row" data-entity-type="${esc(le.entity_type)}" data-entity-id="${le.entity_id}">
                                    <span class="task-link-badge">${esc(ENTITY_TYPE_LABELS[le.entity_type] || le.entity_type)}</span>
                                    <span class="task-link-name">${esc(rptName)}</span>
                                    <button type="button" class="task-link-remove" title="Remove">&times;</button>
                                </div>`);
                        }
                    });
                }
                toast("Form pre-filled from report data");
            } catch (err) {
                toast("Auto-suggest failed: " + err.message);
            } finally {
                suggestBtn.disabled = false;
                suggestBtn.textContent = "Auto-fill from report";
            }
        });
    }

    // Mermaid preview button
    const previewBtn = document.getElementById("doc-f-preview-mermaid");
    if (previewBtn) {
        previewBtn.addEventListener("click", async () => {
            const code = document.getElementById("doc-f-mermaid").value.trim();
            const previewDiv = document.getElementById("doc-f-mermaid-preview");
            if (!code) { previewDiv.innerHTML = '<span style="color:var(--text-dim)">Nothing to preview</span>'; return; }

            if (!window.mermaid) {
                try {
                    await new Promise((resolve, reject) => {
                        const script = document.createElement("script");
                        script.src = "https://cdn.jsdelivr.net/npm/mermaid@10/dist/mermaid.min.js";
                        script.onload = resolve;
                        script.onerror = reject;
                        document.head.appendChild(script);
                    });
                    window.mermaid.initialize({ startOnLoad: false, theme: document.body.classList.contains("dark") ? "dark" : "default" });
                } catch (_) {
                    previewDiv.innerHTML = '<span style="color:var(--red)">Failed to load Mermaid</span>';
                    return;
                }
            }

            try {
                const id = "doc-preview-" + Date.now();
                const { svg } = await window.mermaid.render(id, code);
                previewDiv.innerHTML = svg;
            } catch (err) {
                previewDiv.innerHTML = `<span style="color:var(--red)">Render error: ${esc(err.message || "")}</span>`;
            }
        });
    }
}

async function _showDocCreateForm() {
    const area = document.getElementById("doc-form-area");
    if (!area) return;
    const opts = await api("/api/documentation/options");
    area.innerHTML = await _renderDocForm(null);

    _bindDocFormEvents(opts);

    document.getElementById("doc-f-cancel").addEventListener("click", () => { area.innerHTML = ""; });
    document.getElementById("doc-f-save").addEventListener("click", async () => {
        const data = _collectDocFormData();
        if (!data) return;
        try {
            await apiPostJson("/api/documentation", data);
            toast("Documentation created");
            navigate("documentation");
        } catch (err) {
            toast("Create failed: " + err.message);
        }
    });
}

async function _showDocEditForm(doc) {
    const area = document.getElementById("doc-form-area");
    if (!area) return;
    const opts = await api("/api/documentation/options");
    area.innerHTML = await _renderDocForm(doc);
    area.scrollIntoView({ behavior: "smooth", block: "nearest" });

    _bindDocFormEvents(opts);

    document.getElementById("doc-f-cancel").addEventListener("click", () => {
        area.innerHTML = "";
        showDocDetail(doc);
    });
    document.getElementById("doc-f-save").addEventListener("click", async () => {
        const data = _collectDocFormData();
        if (!data) return;
        try {
            await apiPatch(`/api/documentation/${doc.id}`, data);
            toast("Documentation updated");
            area.innerHTML = "";
            navigate("documentation");
        } catch (err) {
            toast("Update failed: " + err.message);
        }
    });
}

function bindDocumentationPage() {
    const btnNew = document.getElementById("btn-doc-new");
    if (btnNew) btnNew.addEventListener("click", () => _showDocCreateForm());
    _bindArchiveButtons(() => navigate("documentation"));
}


// ── Lineage Diagram ──

const LINEAGE_COLS = [
    { key: "upstreams", label: "Upstream Systems" },
    { key: "flows", label: "Flows" },
    { key: "mv_upstream", label: "Source Dependencies" },
    { key: "sources", label: "Sources" },
    { key: "tables", label: "Power BI Tables" },
    { key: "visuals", label: "Visuals" },
];

const LINEAGE_COL_STORAGE_KEY = "lineage_cols_v2";
const LINEAGE_FLOW_DIAGNOSTIC_DISMISSALS_KEY = "lineage_flow_diagnostic_dismissals_v1";

function _getLineageCols() {
    const defaults = Object.fromEntries(LINEAGE_COLS.map(c => [c.key, true]));
    defaults.visuals = false;
    defaults.tables = false;
    try { const s = sessionStorage.getItem(LINEAGE_COL_STORAGE_KEY); if (s) return { ...defaults, ...JSON.parse(s) }; } catch (_) {}
    return defaults;
}
function _setLineageCols(state) { sessionStorage.setItem(LINEAGE_COL_STORAGE_KEY, JSON.stringify(state)); }

function _lineageColumnDefs(colState, upstreamColumnDefs = []) {
    const columnDefs = [];
    for (const col of LINEAGE_COLS) {
        if (col.key === "mv_upstream") {
            if (colState.mv_upstream) {
                columnDefs.push(...[...upstreamColumnDefs].reverse());
            }
        } else if (colState[col.key]) {
            columnDefs.push({ ...col, stateKey: col.key });
        }
    }
    return columnDefs;
}

function _flowDiagnosticDismissalKey(reportId, item) {
    const target = item?.target || {};
    // PostgreSQL database/schema/relation spelling is exact and can be
    // case-sensitive. Only the host is normalized; even a case-only target
    // edit must resurface a previously dismissed diagnostic.
    const fingerprint = JSON.stringify([
        String(target.server || "").trim().toLowerCase(),
        String(target.database || "").trim(),
        String(target.schema || "").trim(),
        String(target.table || "").trim(),
    ]);
    return `${reportId || "unknown"}|${item?.id || "unknown"}|${fingerprint}`;
}

function _flowDiagnosticDismissals() {
    try {
        const stored = JSON.parse(sessionStorage.getItem(LINEAGE_FLOW_DIAGNOSTIC_DISMISSALS_KEY) || "[]");
        return new Set(Array.isArray(stored) ? stored : []);
    } catch (_) {
        return new Set();
    }
}

function _dismissFlowDiagnostic(reportId, item) {
    const dismissed = _flowDiagnosticDismissals();
    dismissed.add(_flowDiagnosticDismissalKey(reportId, item));
    try {
        sessionStorage.setItem(LINEAGE_FLOW_DIAGNOSTIC_DISMISSALS_KEY, JSON.stringify([...dismissed]));
    } catch (_) {}
}

function _legacyFlowDiagnostic(suggestion) {
    return {
        id: suggestion.id,
        name: suggestion.name,
        target: {
            server: suggestion.sql_server || null,
            database: suggestion.sql_database || null,
            schema: suggestion.sql_schema || null,
            table: suggestion.sql_table || null,
        },
        persisted_source_id: null,
        effective_source_id: null,
        candidate_source_ids: suggestion.target_source_ids || [],
        link_status: "legacy",
        scope_status: "candidate_in_report",
        severity: "warning",
        reason_code: "legacy_display_match",
        message: suggestion.reason || "A display-name match may refer to this report, but it is not executable.",
        recommended_action: "edit_flow",
        executable: false,
    };
}

function _lineageFlowPayloadWarnings(flows, renderedSourceIds) {
    const rendered = new Set([...renderedSourceIds].map(id => String(id)));
    const warnings = [];
    for (const flow of (flows || [])) {
        const missing = (flow.target_source_ids || []).filter(id => !rendered.has(String(id)));
        if (!missing.length) continue;
        warnings.push({
            id: flow.id,
            name: flow.name,
            severity: "warning",
            reason_code: "payload_consistency",
            message: `Flow '${flow.name}' was returned as connected, but its source ${missing.map(id => `#${id}`).join(", ")} is missing from the rendered lineage payload.`,
            recommended_action: "recheck_lineage",
            executable: false,
        });
    }
    return warnings;
}

function _flowPostgresDiagnostic(postgres) {
    if (!postgres) return null;
    const repair = postgres.report_identity_reconciliation || null;
    const repairNeedsAttention = repair
        && !["completed", "not_requested"].includes(repair.status);
    if (["completed", "not_requested"].includes(postgres.status) && !repairNeedsAttention) return null;
    const databases = Object.entries(postgres.databases || {})
        .filter(([, result]) => !["completed", "not_requested", "superseded"].includes(result?.status))
        .map(([database]) => database);
    const status = String(postgres.status || "unknown").replaceAll("_", " ");
    const issues = Array.isArray(repair?.issues) ? repair.issues : [];
    const issueCount = issues.length;
    const unconfigured = issues.find(issue => issue?.reason_code === "unconfigured_catalog_endpoint");
    const globalUnconfigured = Array.isArray(postgres?.unconfigured_catalog_targets)
        ? postgres.unconfigured_catalog_targets[0] : null;
    const unattempted = Array.isArray(postgres?.unattempted_catalog_targets)
        ? postgres.unattempted_catalog_targets[0] : null;
    const cleanupFailure = Array.isArray(postgres?.superseded_cleanup_failures)
        ? postgres.superseded_cleanup_failures[0] : null;
    const repairMessage = repairNeedsAttention
        ? (unconfigured
            ? ` This report reads ${[unconfigured.server, unconfigured.database].filter(Boolean).join("/")}, but Scanner has no configured catalog connection for that endpoint.`
            : ` Report source repair needs attention${issueCount ? ` for ${issueCount} table${issueCount === 1 ? "" : "s"}` : ""}; open Scanner for the exact reason or run a Full Scan to reread Power BI metadata.`)
        : "";
    const globalMessage = globalUnconfigured && !unconfigured
        ? ` Scanner has no configured catalog connection for active source ${[globalUnconfigured.server, globalUnconfigured.database].filter(Boolean).join("/")}.`
        : unattempted
            ? " A catalog target became active during the scan; rerun lineage to cover the final target set."
            : cleanupFailure
                ? " An obsolete query-change alert could not be retired; open Scanner for details."
            : "";
    return `PostgreSQL dependency scan: ${status}${databases.length ? ` (${databases.join(", ")})` : ""}.${repairMessage}${globalMessage}`;
}

function _flowDiagnosticsModel(data, payloadWarnings = []) {
    const reportId = data?.report?.id;
    const raw = data?.flow_diagnostics || {};
    const rawItems = Array.isArray(raw.items) ? [...raw.items] : [];
    const seenLegacy = new Set(rawItems
        .filter(item => item.reason_code === "legacy_display_match")
        .map(item => String(item.id)));
    for (const suggestion of (data?.legacy_flow_suggestions || [])) {
        const legacy = _legacyFlowDiagnostic(suggestion);
        if (!seenLegacy.has(String(legacy.id))) rawItems.push(legacy);
    }

    const dismissed = _flowDiagnosticDismissals();
    const items = [...rawItems, ...payloadWarnings].filter(item => {
        if (!["warning", "blocker"].includes(item.severity)) return false;
        if (item.reason_code !== "legacy_display_match") return true;
        return !dismissed.has(_flowDiagnosticDismissalKey(reportId, item));
    });
    return {
        reportId,
        items,
        postgres: raw.postgres_dependencies || null,
        postgresMessage: _flowPostgresDiagnostic(raw.postgres_dependencies),
        payloadWarningCount: payloadWarnings.length,
    };
}

function _flowDiagnosticsHasRelevantInfo(data, model = _flowDiagnosticsModel(data)) {
    return (data?.flows || []).length > 0
        || model.items.length > 0
        || !!model.postgresMessage;
}

function _flowDiagnosticTargetText(item) {
    const target = item.target || {};
    return target.path || target.filename
        || [target.database, target.schema, target.table].filter(Boolean).join(".");
}

function _flowDiagnosticsHtml(data, { payloadWarnings = [] } = {}) {
    const model = _flowDiagnosticsModel(data, payloadWarnings);
    const hasBanner = model.items.length > 0
        || !!model.postgresMessage;
    if (!hasBanner) return "";

    const blockerCount = model.items.filter(item => item.severity === "blocker").length;
    const summary = [];
    if (model.items.length) {
        summary.push(`${model.items.length} issue${model.items.length === 1 ? "" : "s"} for this report`);
    }
    if (model.postgresMessage) summary.push("PostgreSQL scan needs attention");
    const needsFullScan = model.items.some(
        item => item.reason_code === "server_alias_lineage_gap"
    );

    const itemHtml = model.items.map(item => {
        const target = _flowDiagnosticTargetText(item);
        const legacy = item.reason_code === "legacy_display_match";
        const key = legacy ? _flowDiagnosticDismissalKey(model.reportId, item) : "";
        const actions = [];
        if (item.id != null && item.reason_code !== "payload_consistency") {
            actions.push(`<button class="btn-sm btn-outline" type="button" data-flow-diagnostic-edit="${esc(item.id)}">Edit Flow</button>`);
        }
        if (legacy) {
            actions.push(`<button class="btn-sm btn-outline" type="button" data-flow-diagnostic-dismiss="${esc(key)}">Dismiss</button>`);
        }
        return `<li class="pipeline-${item.severity === "blocker" ? "blocked" : "warning"}" data-flow-diagnostic-item="${esc(item.id)}">
            <strong>${esc(item.name || "Flow lineage")}</strong>
            <span>${esc(item.message || String(item.reason_code || "Flow target needs attention").replaceAll("_", " "))}${target ? ` · ${esc(target)}` : ""}</span>
            ${actions.length ? `<span class="pipeline-diagnostic-actions">${actions.join("")}</span>` : ""}
        </li>`;
    }).join("");
    const details = [
        model.postgresMessage ? `<p class="pipeline-warning">${esc(model.postgresMessage)}</p>` : "",
        itemHtml ? `<ul>${itemHtml}</ul>` : "",
    ].join("");

    return `<div class="pipeline-message ${blockerCount ? "pipeline-blocked" : "pipeline-warning"} lineage-flow-diagnostics" role="status">
        <details ${blockerCount || model.payloadWarningCount || model.postgresMessage ? "open" : ""}>
            <summary><strong>Flow lineage</strong> · ${esc(summary.join(" · "))}</summary>
            ${details}
        </details>
        <div class="pipeline-diagnostic-actions">
            ${needsFullScan ? "" : '<button class="btn-sm btn-outline" type="button" data-flow-diagnostic-recheck>Recheck lineage</button>'}
            <button class="btn-sm btn-outline" type="button" data-flow-diagnostic-scanner>${needsFullScan ? "Open Scanner · Run Scan Now (full scan)" : "Open Scanner"}</button>
        </div>
    </div>`;
}

function _flowsHiddenWarningHtml(data, model = _flowDiagnosticsModel(data)) {
    if (!_flowDiagnosticsHasRelevantInfo(data, model)) return "";
    return `<div class="pipeline-message pipeline-warning lineage-flows-hidden">Flows are hidden—<button class="btn-link" type="button" data-lineage-show-flows>Show Flows</button></div>`;
}

let _lineageRecheckSequence = 0;

async function _recheckFlowLineage(
    reportId,
    button,
    shouldApply = () => true,
    shouldEnable = () => true,
) {
    const original = button?.textContent || "Recheck lineage";
    const operationToken = button ? String(++_lineageRecheckSequence) : null;
    if (button) {
        button.dataset.lineageRecheckOperation = operationToken;
        button.disabled = true;
        button.textContent = "Rechecking...";
    }
    try {
        const reportQuery = reportId ? `?report_id=${encodeURIComponent(reportId)}` : "";
        const start = await apiPost(`/api/scanner/jobs/postgres-lineage${reportQuery}`);
        toast(start.message || "PostgreSQL lineage recheck started. Progress is available in Scanner.");
        const compatible = start.accepted === true || start.reused === true;
        if (!compatible) return null;
        const result = await _waitForScannerJob(
            start.job_id,
            () => (!button || button.isConnected) && shouldApply(),
        );
        if (!result) return null;
        const status = result.display_status || result.status || "failed";
        if (status === "stale") {
            toast("PostgreSQL lineage recheck may be stuck. Open Scanner for its last heartbeat and Stop control.");
            return null;
        }
        if (!["completed", "completed_with_warnings"].includes(status)) {
            toast(result.message || `PostgreSQL lineage recheck ${String(status).replaceAll("_", " ")}. Open Scanner for details.`);
            return null;
        }
        toast(result.message || (status === "completed" ? "PostgreSQL lineage rechecked." : "PostgreSQL lineage rechecked with warnings."));
        if (reportId && shouldApply()) {
            const updated = await api(`/api/lineage/report/${reportId}/diagram`);
            if (!shouldApply()) return null;
            window._lineageData = updated;
            if (document.getElementById("lineage-container")) _renderLineageDiagram(updated);
            return updated;
        }
        return null;
    } catch (err) {
        toast("Lineage was not rechecked: " + err.message);
        return null;
    } finally {
        if (
            button?.isConnected
            && button.dataset.lineageRecheckOperation === operationToken
        ) {
            delete button.dataset.lineageRecheckOperation;
            button.disabled = !shouldEnable();
            button.textContent = original;
        }
    }
}

function _bindLineageFlowDiagnosticActions(root, data, { afterRecheck = null, payloadWarnings = [] } = {}) {
    if (!root) return;
    const reportId = data?.report?.id;
    const model = _flowDiagnosticsModel(data);
    root.querySelectorAll("[data-lineage-show-flows]").forEach(button => {
        button.addEventListener("click", () => {
            const state = _getLineageCols();
            state.flows = true;
            _setLineageCols(state);
            document.querySelector('.lineage-col-toggle[data-col="flows"]')?.classList.add("active");
            if (window._lineageData) _renderLineageDiagram(window._lineageData);
        });
    });
    root.querySelectorAll("[data-flow-diagnostic-recheck]").forEach(button => {
        button.addEventListener("click", async () => {
            const updated = await _recheckFlowLineage(reportId, button);
            if (updated && afterRecheck) afterRecheck(updated);
        });
    });
    root.querySelectorAll("[data-flow-diagnostic-scanner]").forEach(button => {
        button.addEventListener("click", async () => {
            button.closest(".task-modal-overlay")?.remove();
            await navigate("scanner");
        });
    });
    root.querySelectorAll("[data-flow-diagnostic-edit]").forEach(button => {
        button.addEventListener("click", async () => {
            const flowId = Number(button.dataset.flowDiagnosticEdit);
            button.closest(".task-modal-overlay")?.remove();
            await navigate("flows");
            const flow = (window._flowsState?.flows || []).find(item => Number(item.id) === flowId);
            if (!flow) {
                toast("That Flow is no longer available.");
                return;
            }
            _flowShowView("builder", flow);
        });
    });
    root.querySelectorAll("[data-flow-diagnostic-dismiss]").forEach(button => {
        button.addEventListener("click", () => {
            const key = button.dataset.flowDiagnosticDismiss;
            const item = model.items.find(candidate =>
                candidate.reason_code === "legacy_display_match"
                && _flowDiagnosticDismissalKey(reportId, candidate) === key
            );
            if (item) _dismissFlowDiagnostic(reportId, item);
            const banner = button.closest(".lineage-flow-diagnostics");
            const replacementHtml = _flowDiagnosticsHtml(data, { payloadWarnings });
            if (!banner || !replacementHtml) {
                banner?.remove();
                return;
            }
            const holder = document.createElement("div");
            holder.innerHTML = replacementHtml;
            const replacement = holder.firstElementChild;
            banner.replaceWith(replacement);
            _bindLineageFlowDiagnosticActions(replacement, data, { afterRecheck, payloadWarnings });
        });
    });
}

async function renderLineageDiagram() {
    const showArchived = sessionStorage.getItem("lineage_show_archived") === "1";
    const reports = await api("/api/reports" + (showArchived ? "?include_archived=true" : ""));
    const colState = _getLineageCols();
    return `
        <div class="page-header">
            <h2>Pipelines</h2>
            <p class="page-subtitle">Trace and refresh the governed path from each report to its upstream systems</p>
        </div>
        <div class="lineage-controls">
            <select id="lineage-report-select" class="lineage-dropdown">
                <option value="">Select a report...</option>
                ${reports.map(r => `<option value="${r.id}">${esc(r.name)}${r.archived ? " (archived)" : ""}${r.status === "degraded" ? " \u26a0" : ""}</option>`).join("")}
            </select>
            <button class="btn-outline lineage-refresh-report" id="lineage-recheck" type="button" disabled>Recheck lineage</button>
            <button class="btn-outline lineage-refresh-report" id="lineage-report-refresh" type="button" disabled>Refresh report</button>
            <button class="btn-primary lineage-refresh-report" id="lineage-full-refresh" type="button" disabled>Refresh full pipeline</button>
            <label class="lineage-archive-toggle"><input type="checkbox" id="lineage-show-archived" ${showArchived ? "checked" : ""}> Show archived reports</label>
            <div class="lineage-col-toggles" id="lineage-col-toggles">
                ${LINEAGE_COLS.map(c => `<button class="lineage-col-toggle${colState[c.key] ? ' active' : ''}" data-col="${c.key}">${c.label}</button>`).join("")}
            </div>
        </div>
        <div id="lineage-pipeline-status" class="pipeline-run-status" hidden></div>
        <div id="lineage-container" class="lineage-container">
            <div class="lineage-placeholder">Select a report above to view its data lineage</div>
        </div>
    `;
}

function bindLineageDiagramPage() {
    const sel = document.getElementById("lineage-report-select");
    const lineageRecheck = document.getElementById("lineage-recheck");
    const reportRefresh = document.getElementById("lineage-report-refresh");
    const fullRefresh = document.getElementById("lineage-full-refresh");
    if (!sel) return;
    document.getElementById("lineage-show-archived")?.addEventListener("change", event => {
        sessionStorage.setItem("lineage_show_archived", event.target.checked ? "1" : "0");
        navigate("lineage");
    });
    sel.addEventListener("change", async () => {
        const id = sel.value;
        if (window._pipelineRunTimer) {
            clearTimeout(window._pipelineRunTimer);
            window._pipelineRunTimer = null;
        }
        const pipelineStatus = document.getElementById("lineage-pipeline-status");
        if (pipelineStatus) {
            pipelineStatus.hidden = true;
            pipelineStatus.innerHTML = "";
        }
        lineageRecheck.disabled = !id || !!lineageRecheck.dataset.lineageRecheckOperation;
        reportRefresh.disabled = true;
        fullRefresh.disabled = !id;
        reportRefresh.dataset.canRefresh = "0";
        if (!id) {
            document.getElementById("lineage-container").innerHTML =
                '<div class="lineage-placeholder">Select a report above to view its data lineage</div>';
            return;
        }
        document.getElementById("lineage-container").innerHTML =
            '<div class="lineage-placeholder">Loading lineage...</div>';
        try {
            const data = await api(`/api/lineage/report/${id}/diagram`);
            if (sel.value !== id) return;
            window._lineageData = data;
            reportRefresh.dataset.canRefresh = data.report.can_refresh ? "1" : "0";
            reportRefresh.disabled = !data.report.can_refresh;
            reportRefresh.title = data.report.can_refresh
                ? (data.report.pbi_dataset_id
                    ? `Refresh ${data.report.name} in Power BI`
                    : `Find ${data.report.name}'s semantic model in Power BI and refresh it`)
                : data.report.kind === "html"
                    ? "An HTML report is refreshed by its Flow in Flows"
                    : "Power BI refresh is unavailable because no workspace is configured";
            const htmlReport = data.report.kind === "html";
            fullRefresh.disabled = htmlReport;
            fullRefresh.title = htmlReport ? "An HTML report is refreshed from Flows > HTML Reports" : "";
            _renderLineageDiagram(data);
            api(`/api/pipelines/reports/${id}/runs/latest`)
                .then(run => {
                    if (sel.value !== id || !run || Number(run.report_id) !== Number(id)) return;
                    _renderPipelineRunStatus(run, Number(id));
                    if (!["succeeded", "failed"].includes(run.status)
                            || ["pending", "pending_receipt"].includes(run.notification_status)) {
                        _pollPipelineRun(run.id, Number(id));
                    }
                })
                .catch(() => {});
        } catch (e) {
            document.getElementById("lineage-container").innerHTML =
                `<div class="lineage-placeholder" style="color:var(--red)">Error: ${e.message}</div>`;
        }
    });
    lineageRecheck?.addEventListener("click", async () => {
        const reportId = sel.value;
        if (!reportId || lineageRecheck.disabled) return;
        await _recheckFlowLineage(
            reportId,
            lineageRecheck,
            () => sel.value === reportId,
            () => !!sel.value,
        );
    });
    reportRefresh?.addEventListener("click", async () => {
        const reportId = sel.value;
        if (!reportId || reportRefresh.dataset.canRefresh !== "1" || reportRefresh.disabled) return;
        const original = reportRefresh.textContent;
        reportRefresh.disabled = true;
        reportRefresh.textContent = "Requesting...";
        try {
            await apiPost(`/api/reports/${reportId}/refresh`);
            toast("Power BI refresh requested. Its status will update on the next Power BI sync.");
        } catch (err) {
            toast("Power BI refresh was not requested: " + err.message);
        } finally {
            reportRefresh.textContent = original;
            reportRefresh.disabled = reportRefresh.dataset.canRefresh !== "1";
        }
    });
    fullRefresh?.addEventListener("click", async () => {
        const reportId = sel.value;
        if (!reportId || fullRefresh.disabled) return;
        const original = fullRefresh.textContent;
        fullRefresh.disabled = true;
        fullRefresh.textContent = "Checking...";
        try {
            const plan = await api(`/api/pipelines/reports/${reportId}/refresh-plan`);
            _openPipelinePreview(plan, async () => {
                const run = await apiPostJson(`/api/pipelines/reports/${reportId}/runs`, {
                    plan_token: plan.plan_token,
                });
                _renderPipelineRunStatus(run, Number(reportId));
                _pollPipelineRun(run.id, Number(reportId));
                toast(`Full-pipeline refresh #${run.id} started.`);
            });
        } catch (err) {
            toast("Pipeline preview failed: " + err.message);
        } finally {
            fullRefresh.textContent = original;
            fullRefresh.disabled = !sel.value || window._lineageData?.report?.kind === "html";
        }
    });
    document.querySelectorAll(".lineage-col-toggle").forEach(btn => {
        btn.addEventListener("click", () => {
            const key = btn.dataset.col;
            const state = _getLineageCols();
            state[key] = !state[key];
            if (Object.values(state).filter(Boolean).length === 0) { state[key] = true; return; }
            _setLineageCols(state);
            btn.classList.toggle("active", state[key]);
            if (window._lineageData) _renderLineageDiagram(window._lineageData);
        });
    });
}

// Visual type classification
const _linChartTypes = new Set(["barChart","clusteredBarChart","stackedBarChart","columnChart","clusteredColumnChart","stackedColumnChart","lineChart","areaChart","lineClusteredColumnComboChart","lineStackedColumnComboChart","pieChart","donutChart","treemap","waterfallChart","funnel","ribbonChart","scatterChart","decompositionTreeVisual","gauge"]);
const _linCardTypes = new Set(["card","multiRowCard","cardVisual","kpi"]);
const _linSlicerTypes = new Set(["slicer","advancedSlicerVisual"]);
const _linMatrixTypes = new Set(["tableEx","pivotTable","table"]);
function _linCat(t) {
    if (_linChartTypes.has(t)) return "Charts";
    if (_linCardTypes.has(t)) return "Cards";
    if (_linSlicerTypes.has(t)) return "Slicers";
    if (_linMatrixTypes.has(t)) return "Tables & Matrices";
    return "Other";
}

function _lineageSourceLayers(data, directSourceIds) {
    const sourceMap = new Map();
    for (const source of (data.sources || [])) sourceMap.set(source.id, source);

    // Backward-compatible fallback for an older API response where upstream
    // source details lived only on dependency rows.
    for (const dep of (data.source_deps || [])) {
        if (!sourceMap.has(dep.depends_on_id)) {
            sourceMap.set(dep.depends_on_id, {
                id: dep.depends_on_id,
                name: dep.depends_on_name,
                type: dep.depends_on_type,
                status: dep.depends_on_status,
                last_data_at: dep.depends_on_last_data_at,
                row_count: dep.depends_on_row_count,
                custom_fresh_days: dep.depends_on_custom_fresh_days,
                freshness_rule_type: dep.depends_on_freshness_rule_type,
                freshness_schedule_days: dep.depends_on_freshness_schedule_days,
            });
        }
    }

    const depsBySource = new Map();
    for (const dep of (data.source_deps || [])) {
        if (!depsBySource.has(dep.source_id)) depsBySource.set(dep.source_id, []);
        depsBySource.get(dep.source_id).push(dep.depends_on_id);
    }

    // First find the reachable subgraph and each source's nearest level. This
    // pass is also the cycle-safe boundary for everything that follows.
    const nearestDepth = new Map();
    const discoveryQueue = [];
    for (const sourceId of directSourceIds) {
        if (!sourceMap.has(sourceId) || nearestDepth.has(sourceId)) continue;
        nearestDepth.set(sourceId, 0);
        discoveryQueue.push(sourceId);
    }
    for (let i = 0; i < discoveryQueue.length; i++) {
        const sourceId = discoveryQueue[i];
        const nextDepth = nearestDepth.get(sourceId) + 1;
        for (const dependencyId of (depsBySource.get(sourceId) || [])) {
            if (!sourceMap.has(dependencyId) || nearestDepth.has(dependencyId)) continue;
            nearestDepth.set(dependencyId, nextDepth);
            discoveryQueue.push(dependencyId);
        }
    }

    // Assign the longest DAG depth so every non-cyclic dependency edge moves
    // to an increasing depth, even when a shared ancestor is reached by unequal paths.
    // If malformed data contains a cycle, deterministically break that cycle
    // at the nearest remaining node; downstream dependencies then continue at
    // increasing levels.
    const reachableIds = new Set(nearestDepth.keys());
    const indegree = new Map([...reachableIds].map(sourceId => [sourceId, 0]));
    for (const sourceId of reachableIds) {
        for (const dependencyId of (depsBySource.get(sourceId) || [])) {
            if (reachableIds.has(dependencyId)) {
                indegree.set(dependencyId, indegree.get(dependencyId) + 1);
            }
        }
    }

    const depthById = new Map();
    for (const sourceId of directSourceIds) {
        if (reachableIds.has(sourceId)) depthById.set(sourceId, 0);
    }
    const processed = new Set();
    const compareSourceIds = (a, b) =>
        (nearestDepth.get(a) - nearestDepth.get(b)) ||
        ((sourceMap.get(a)?.name || "").localeCompare(sourceMap.get(b)?.name || "")) ||
        (a - b);
    const ready = [...reachableIds].filter(sourceId => indegree.get(sourceId) === 0).sort(compareSourceIds);
    const enqueueReady = sourceId => {
        if (!processed.has(sourceId) && !ready.includes(sourceId)) {
            ready.push(sourceId);
            ready.sort(compareSourceIds);
        }
    };

    while (processed.size < reachableIds.size) {
        if (ready.length === 0) {
            const remainingIds = [...reachableIds].filter(sourceId => !processed.has(sourceId));
            const remainingSet = new Set(remainingIds);
            const isInRemainingCycle = startId => {
                const stack = (depsBySource.get(startId) || []).filter(id => remainingSet.has(id));
                const seen = new Set();
                while (stack.length > 0) {
                    const sourceId = stack.pop();
                    if (sourceId === startId) return true;
                    if (seen.has(sourceId)) continue;
                    seen.add(sourceId);
                    for (const dependencyId of (depsBySource.get(sourceId) || [])) {
                        if (remainingSet.has(dependencyId)) stack.push(dependencyId);
                    }
                }
                return false;
            };
            const cycleIds = remainingIds.filter(isInRemainingCycle);
            const cycleEntry = (cycleIds.length > 0 ? cycleIds : remainingIds)
                .sort(compareSourceIds)[0];
            enqueueReady(cycleEntry);
        }

        const sourceId = ready.shift();
        if (processed.has(sourceId)) continue;
        processed.add(sourceId);
        const sourceDepth = depthById.get(sourceId) ?? nearestDepth.get(sourceId) ?? 0;
        depthById.set(sourceId, sourceDepth);

        for (const dependencyId of (depsBySource.get(sourceId) || [])) {
            if (!reachableIds.has(dependencyId) || processed.has(dependencyId)) continue;
            const candidateDepth = sourceDepth + 1;
            if (candidateDepth > (depthById.get(dependencyId) ?? -1)) {
                depthById.set(dependencyId, candidateDepth);
            }
            indegree.set(dependencyId, Math.max(0, indegree.get(dependencyId) - 1));
            if (indegree.get(dependencyId) === 0) enqueueReady(dependencyId);
        }
    }

    const layers = [];
    for (const [sourceId, depth] of depthById) {
        if (!layers[depth]) layers[depth] = [];
        layers[depth].push(sourceMap.get(sourceId));
    }
    for (const layer of layers) {
        if (layer) layer.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
    }

    // Reduce crossings with alternating barycentric sweeps. Alphabetical order
    // is deterministic but visually arbitrary; positioning each upstream card
    // near the average position of its connected cards produces much calmer
    // fans without changing the column/depth assignment.
    const parentsById = new Map();
    for (const sourceId of reachableIds) {
        for (const dependencyId of (depsBySource.get(sourceId) || [])) {
            if (!reachableIds.has(dependencyId)) continue;
            if (!parentsById.has(dependencyId)) parentsById.set(dependencyId, []);
            parentsById.get(dependencyId).push(sourceId);
        }
    }
    const reorderByNeighbors = (depth, neighborDepth, getNeighborIds) => {
        const layer = layers[depth];
        const neighbors = layers[neighborDepth];
        if (!layer || layer.length < 2 || !neighbors?.length) return;
        const positions = new Map(neighbors.map((item, index) => [item.id, index]));
        const scored = layer.map((item, originalIndex) => {
            const linked = getNeighborIds(item.id)
                .filter(id => depthById.get(id) === neighborDepth && positions.has(id))
                .map(id => positions.get(id));
            const score = linked.length
                ? linked.reduce((sum, value) => sum + value, 0) / linked.length
                : Number.POSITIVE_INFINITY;
            return { item, originalIndex, score };
        });
        scored.sort((a, b) => (a.score - b.score) || (a.originalIndex - b.originalIndex));
        layers[depth] = scored.map(entry => entry.item);
    };
    for (let pass = 0; pass < 4; pass++) {
        for (let depth = 1; depth < layers.length; depth++) {
            reorderByNeighbors(depth, depth - 1, id => parentsById.get(id) || []);
        }
        for (let depth = layers.length - 2; depth >= 1; depth--) {
            reorderByNeighbors(depth, depth + 1, id => depsBySource.get(id) || []);
        }
    }

    return { sourceMap, depthById, layers };
}

// An HTML report's lineage: how it is refreshed and published, then what it reads.
// How Metronome learned what the report reads, in one sentence.
function _lineageHtmlSourcesNote(data) {
    const found = data.html_sources || {};
    const counts = found.counts || {};
    const linked = Number(counts.linked || 0);
    const waiting = Number(counts.unverified || 0) + Number(counts.ambiguous || 0);
    const parts = [];
    if (!found.read) {
        parts.push(linked
            ? "The materialized view this report waits for is linked below. The tables its script queries are read from the repository at the next refresh."
            : "Metronome reads the tables and views this report queries from its repository at each refresh. Run the report once from Flows > HTML Reports to see its sources here.");
    } else {
        const commit = found.commit ? ` at commit ${esc(String(found.commit).slice(0, 7))}` : "";
        parts.push(`${linked} relation${linked === 1 ? "" : "s"} read from the repository${commit}, ${esc(timeAgo(found.read_at))}${found.run_id ? ` (<a href="/flow-runs/${Number(found.run_id)}" target="_blank" rel="noopener">run #${Number(found.run_id)}</a>)` : ""}.`);
        if (!found.complete) parts.push("That refresh did not finish reading the repository, so the list may be incomplete.");
        if (!linked && !waiting) parts.push("No query naming a PostgreSQL relation was found. A script that builds its SQL at run time can declare what it reads with a METRONOME_SOURCE line.");
    }
    if (waiting) {
        const names = (found.waiting || []).slice(0, 5).map(name => `<code>${esc(name)}</code>`).join(", ");
        parts.push(`${waiting} name${waiting === 1 ? " is" : "s are"} not confirmed yet${names ? ` (${names}${waiting > 5 ? ", …" : ""})` : ""}. Recheck lineage asks PostgreSQL again.`);
    }
    if (Number(found.dropped || 0) > 0) parts.push(`${Number(found.dropped)} more name(s) were beyond the limit and were not checked.`);
    return parts.join(" ");
}

function _lineageHtmlReportHtml(data) {
    const report = data.report || {};
    const flow = data.refresh_flow;
    const link = (url, text) => url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>` : `<span class="flow-muted">Not set</span>`;
    const step = (kind, title, detail) => `<li><span class="lineage-html-kind">${kind}</span><strong>${title}</strong><small>${detail}</small></li>`;
    const flowDetail = flow
        ? `${flow.last_status ? `last refresh ${esc(flow.last_status)} ${esc(timeAgo(flow.last_finished_at))}` : "not refreshed yet"}`
        : "The Flow that refreshed this report was deleted.";
    return `<div class="lineage-html-report">
        <ol class="lineage-html-chain" aria-label="How this HTML report is refreshed">
            ${step("Repository", link(report.repository_url, "The report's repository"), "Metronome pulls it, then runs the refresh script it carries")}
            ${step("Flow", flow ? `<a href="#flows">${esc(flow.name)}</a>` : "No Flow", flowDetail)}
            ${step("HTML report", esc(report.name || ""), `Report ID ${esc(flow?.report_key || "unknown")} · ${link(report.repository_url, "repository")}`)}
            ${step("Published site", link(report.site_url, report.site_url ? "Open the site" : ""), "GitHub Pages; a push does not confirm the deployment")}
        </ol>
        <p class="lineage-html-note" role="status"><strong>What this report reads.</strong> ${_lineageHtmlSourcesNote(data)}</p>
    </div>`;
}

// The report itself as the last column of its diagram.
function _lineageHtmlReportCard(data) {
    const report = data.report || {};
    const flow = data.refresh_flow;
    const state = !flow?.last_status ? "lin-st-warn" : flow.last_status === "succeeded" ? "lin-st-ok" : "lin-st-err";
    const refreshed = flow?.last_status
        ? `Last refresh ${esc(String(flow.last_status).replaceAll("_", " "))} ${esc(timeAgo(flow.last_finished_at))}`
        : "Not refreshed yet";
    return `<div class="lin-card lin-html-report-card ${state}" data-lin-id="html-report" title="${esc(report.name || "")}">
        <div class="lin-card-hdr"><span class="lin-card-lbl">${esc(report.name || "")}</span></div>
        <div class="lin-card-facts"><span>${refreshed}</span>${flow ? `<span class="lin-card-sep">-</span><span>Flow ${esc(flow.name)}</span>` : ""}</div>
    </div>`;
}

// An HTML report has no Power BI tables or visuals: its diagram ends at the report.
function _lineageHtmlColumnDefs(columnDefs) {
    return [
        ...columnDefs.filter(col => !["tables", "visuals"].includes(col.key)),
        { key: "html_report", label: "HTML report", stateKey: "html_report" },
    ];
}

// Where one linked relation was found, for the connection's explanation.
function _lineageHtmlSourceEvidence(table) {
    const found = table?.html_source;
    if (!found) return "linked to this report by hand under Sources";
    if (found.found_by === "schedule") return "the report is set to refresh after this materialized view";
    if (found.found_by === "script") return `declared by the refresh script${found.evidence ? ` (${found.evidence})` : ""}`;
    return found.evidence ? `queried in ${found.evidence}` : "queried in the repository";
}

function _renderLineageDiagram(data) {
    const container = document.getElementById("lineage-container");
    window._linHL = null;
    if (window._lineageBindTimer) {
        clearTimeout(window._lineageBindTimer);
        window._lineageBindTimer = null;
    }
    const colState = _getLineageCols();

    // === Process data ===
    const visualNodes = [];
    const fieldMap = new Map();
    for (const page of data.pages) {
        for (const v of page.visuals) {
            const fieldKeys = (v.fields || []).map(f => `${f.table}.${f.field}`);
            visualNodes.push({ id: `visual-${v.visual_db_id}`, type: v.visual_type, title: v.title, fields: fieldKeys, page: page.page_name });
            for (const f of (v.fields || [])) {
                const key = `${f.table}.${f.field}`;
                if (!fieldMap.has(key)) fieldMap.set(key, { table: f.table, field: f.field });
            }
        }
    }

    // Group visuals: page -> type -> visuals
    const pageGroups = new Map();
    for (const v of visualNodes) {
        if (!pageGroups.has(v.page)) pageGroups.set(v.page, new Map());
        const cat = _linCat(v.type);
        const pg = pageGroups.get(v.page);
        if (!pg.has(cat)) pg.set(cat, []);
        pg.get(cat).push(v);
    }

    // Fields grouped by table
    const fieldsByTable = new Map();
    for (const [key, f] of fieldMap) {
        if (!fieldsByTable.has(f.table)) fieldsByTable.set(f.table, []);
        fieldsByTable.get(f.table).push({ id: `field-${key}`, key, table: f.table, field: f.field });
    }

    // Tables, sources, flows, upstreams
    const tableMap = new Map();
    for (const t of data.tables) tableMap.set(t.table_name, {
        id: t.id,
        name: t.table_name,
        source_id: t.source_id,
        edge_insight: t.edge_insight || null,
        html_source: t.html_source || null,
    });
    const upstreamMap = new Map();
    for (const u of data.upstreams) upstreamMap.set(u.id, u);

    // Filter to used items only
    const usedTableNames = new Set([...fieldMap.values()].map(f => f.table));
    const tableNodes = [...tableMap.values()].filter(t => usedTableNames.has(t.name) || t.source_id);
    const usedSourceIds = new Set(tableNodes.map(t => t.source_id).filter(Boolean));
    const { layers: sourceLayers } = _lineageSourceLayers(data, usedSourceIds);
    const sourceNodes = sourceLayers[0] || [];
    const allSourceNodes = sourceLayers.flatMap(layer => layer || []);
    const allSourceIds = new Set(allSourceNodes.map(s => String(s.id)));
    const usedUpstreamIds = new Set(allSourceNodes.map(s => s.upstream_id).filter(Boolean));
    const upstreamNodes = [...upstreamMap.values()].filter(u => usedUpstreamIds.has(u.id));
    // The API has already resolved report scope and exact target identity. Keep
    // its confirmed Flow list authoritative; a partial payload is diagnosed
    // visibly below instead of silently filtering the Flow out a second time.
    const flowNodes = [...(data.flows || [])];
    const flowPayloadWarnings = _lineageFlowPayloadWarnings(flowNodes, allSourceIds);

    const htmlReport = data.report?.kind === "html";
    if (htmlReport && tableNodes.length === 0) {
        container.innerHTML = _lineageHtmlReportHtml(data);
        return;
    }
    if (visualNodes.length === 0 && tableNodes.length === 0) {
        container.innerHTML = '<div class="lineage-placeholder">No visual lineage data. Run a layout scan from Scanner.</div>';
        return;
    }

    // Status helpers
    const hasLineageRule = (item, prefix = "") => {
        const ruleType = item[`${prefix}freshness_rule_type`];
        const customDays = item[`${prefix}custom_fresh_days`];
        return !!ruleType || (customDays != null && customDays > 0);
    };
    const lineageState = (item, prefix = "") => {
        const status = item[`${prefix}status`] || "unknown";
        const lastDate = item[`${prefix}last_data_at`];
        if (!hasLineageRule(item, prefix)) return "warn";
        if (!lastDate) return "warn";
        if (["fresh", "current"].includes(status)) return "ok";
        if (["stale", "outdated", "error", "degraded"].includes(status)) return "err";
        if (["unknown", "no_connection", "no_rule"].includes(status)) return "warn";
        return "warn";
    };
    const stCls = (item, prefix = "") => ({ ok: "lin-st-ok", err: "lin-st-err", warn: "lin-st-warn" }[lineageState(item, prefix)] || "lin-st-warn");
    const sourceFacts = (item, prefix = "") => {
        const lastDate = item[`${prefix}last_data_at`];
        const rowCount = item[`${prefix}row_count`];
        const parts = [];
        if (lastDate) parts.push(`<span title="${esc(formatDate(lastDate))}">${timeAgo(lastDate)}</span>`);
        if (rowCount != null) {
            const zeroClass = Number(rowCount) === 0 ? ' class="lin-rows-zero"' : "";
            parts.push(`<span${zeroClass} title="Rows from latest probe">${fmtRows(rowCount)} rows</span>`);
        }
        return parts.length ? `<div class="lin-card-facts">${parts.join('<span class="lin-card-sep">-</span>')}</div>` : "";
    };
    const stDot = (item, prefix = "") => {
        const state = lineageState(item, prefix);
        const lastDate = item[`${prefix}last_data_at`];
        const status = item[`${prefix}status`] || "unknown";
        const c = { ok: "var(--green)", err: "var(--red)", warn: "var(--yellow)" };
        let title = "Freshness rule not set";
        if (hasLineageRule(item, prefix)) {
            title = lastDate ? `${status}: refreshed ${timeAgo(lastDate)}` : `${status}: no refresh date`;
        }
        const label = state === "ok" ? "Healthy" : state === "err" ? "Degraded" : "Unknown";
        return `<span class="lin-status"><span class="lin-dot" style="background:${c[state]}" title="${esc(title)}"></span><span>${label}</span></span>`;
    };

    // === Column HTML builders ===
    const colHtml = {};
    const catOrder = ["Charts", "Cards", "Slicers", "Tables & Matrices", "Other"];
    let visCount = 0;

    // -- Visuals --
    let visH = "";
    for (const [pageName, typeMap] of pageGroups) {
        let pCount = 0;
        for (const arr of typeMap.values()) pCount += arr.length;
        visCount += pCount;
        let typeH = "";
        for (const cat of catOrder) {
            const vs = typeMap.get(cat);
            if (!vs) continue;
            let vr = "";
            for (const v of vs) {
                const label = v.title || (v.fields.length > 0 ? v.fields.slice(0, 2).map(f => f.split(".").pop().replace(/_/g, " ")).join(", ") : "") || _visualTypeLabel(v.type);
                vr += `<div class="lin-subrow" data-lin-id="${v.id}"><span class="lin-vtype">${_visualTypeLabel(v.type)}</span><span class="lin-subrow-label">${esc(label)}</span></div>`;
            }
            typeH += `<div class="lin-subgroup"><div class="lin-subgroup-hdr"><button type="button" class="lin-chev" data-lin-toggle aria-label="Expand ${esc(cat)}">&#9654;</button><span>${cat}</span><span class="lin-cnt">${vs.length}</span></div><div class="lin-subgroup-body">${vr}</div></div>`;
        }
        visH += `<div class="lin-card" data-lin-id="page-${pageName.replace(/"/g, "&quot;")}"><div class="lin-card-hdr"><button type="button" class="lin-chev" data-lin-toggle aria-label="Expand ${esc(pageName)}">&#9654;</button><span class="lin-card-lbl">${esc(pageName)}</span><span class="lin-card-meta">${pCount}</span></div><div class="lin-card-body">${typeH}</div></div>`;
    }
    colHtml.visuals = visH;

    // -- Tables --
    let tblH = "";
    for (const t of tableNodes) {
        const fields = fieldsByTable.get(t.name) || [];
        const noSrc = t.source_id ? "" : ' <span class="lin-hint">no source</span>';
        let fH = "";
        if (fields.length > 0) {
            const fRows = fields.map(f => {
                const isMeasure = /^[A-Z]/.test(f.field) && /\s/.test(f.field);
                return `<div class="lin-subrow" data-lin-id="${f.id}"><span class="lin-ficon">${isMeasure ? "fx" : "&#9632;"}</span><span class="lin-subrow-label">${esc(f.field)}</span>${isMeasure ? '<span class="lin-fbadge">measure</span>' : ""}</div>`;
            }).join("");
            fH = `<div class="lin-card-body">${fRows}</div>`;
        }
        tblH += `<div class="lin-card" data-lin-id="table-${t.name}"><div class="lin-card-hdr">${fields.length ? `<button type="button" class="lin-chev" data-lin-toggle aria-label="Expand ${esc(t.name)} fields">&#9654;</button>` : ''}<span class="lin-card-lbl">${esc(t.name)}</span>${fields.length ? `<span class="lin-card-meta">${fields.length} fields</span>` : ""}${noSrc}</div>${fH}</div>`;
    }
    colHtml.tables = tblH;

    // -- Sources and every recursively upstream level --
    // Build dep map: source_id -> list of upstream source objects
    const depMap = new Map();
    for (const d of (data.source_deps || [])) {
        if (!depMap.has(d.source_id)) depMap.set(d.source_id, []);
        depMap.get(d.source_id).push(d);
    }

    // Check which MVs have stale upstream data
    const mvStaleUpstream = new Set();
    for (const s of allSourceNodes) {
        const deps = depMap.get(s.id);
        if (!deps) continue;
        for (const d of deps) {
            if (s.last_data_at && d.depends_on_last_data_at && d.depends_on_last_data_at > s.last_data_at) {
                mvStaleUpstream.add(s.id);
            }
        }
    }

    const sourceCardHtml = (s, isUpstream = false) => {
        const hasDeps = depMap.has(s.id);
        const isMV = hasDeps ? ' <span class="lin-mv-badge">MV</span>' : '';
        const staleUp = mvStaleUpstream.has(s.id) ? ' <span class="lin-dep-warn" title="Upstream data is newer than last refresh">!</span>' : '';
        const upstreamClass = isUpstream ? " lin-src-upstream" : "";
        const refresh = hasDeps && s.postgres_ref
            ? `<button class="lin-refresh-action" type="button" data-lin-refresh-mv="${s.id}" aria-label="Refresh materialized view ${esc(s.name)}">Refresh</button>`
            : "";
        const sampleAttrs = s.postgres_identity
            ? ` data-lin-sample-source="${s.id}" tabindex="0" aria-label="${esc(s.name)}. Focus or hover to preview cached rows."`
            : "";
        return `<div class="lin-card lin-src${upstreamClass} ${stCls(s)}" data-lin-id="source-${s.id}"${sampleAttrs} title="${esc(s.name)}"><div class="lin-card-hdr">${stDot(s)}<span class="lin-card-lbl">${esc(s.name)}</span>${isMV}${staleUp}${refresh}</div>${sourceFacts(s)}</div>`;
    };

    colHtml.sources = sourceNodes.map(s => sourceCardHtml(s)).join("");
    const upstreamColumnDefs = [];
    for (let depth = 1; depth < sourceLayers.length; depth++) {
        const layer = sourceLayers[depth] || [];
        if (layer.length === 0) continue;
        const key = `mv_upstream_${depth}`;
        colHtml[key] = layer.map(s => sourceCardHtml(s, true)).join("");
        upstreamColumnDefs.push({ key, label: `Upstream ${depth}`, stateKey: "mv_upstream" });
    }

    // -- Flows --
    const flowStateClass = flow => {
        if (flow.last_status === "failed") return "lin-st-err";
        if (flow.last_status === "succeeded") return "lin-st-ok";
        return "lin-st-warn";
    };
    let flowH = "";
    for (const flow of flowNodes) {
        const tentative = flow.executable === false;
        const active = flow.has_active_run || ["queued", "claimed", "running"].includes(flow.last_status);
        const statusLabel = flow.last_status ? flow.last_status.replaceAll("_", " ") : "never run";
        const loaded = flow.last_success_at
            ? `<span title="${esc(formatDate(flow.last_success_at))}">Loaded ${timeAgo(flow.last_success_at)}</span>`
            : "<span>Never loaded</span>";
        const target = flow.target_kind === "file"
            ? (flow.target?.filename || flow.filename_template || "")
            : [flow.sql_schema, flow.sql_table].filter(Boolean).join(".");
        flowH += `<div class="lin-card lin-flow ${tentative ? "lin-flow-suggestion" : ""} ${flowStateClass(flow)}" data-lin-id="flow-${flow.id}" title="${esc(tentative ? "Possible filename match only; this Flow is not run automatically by Pipelines." : (flow.last_error || flow.name))}">
            <div class="lin-card-hdr"><span class="lin-card-lbl">${esc(flow.name)}</span><span class="lin-flow-status">${esc(statusLabel)}</span><button class="lin-refresh-action" type="button" data-lin-refresh-flow="${flow.id}" ${active ? "disabled" : ""} aria-label="Refresh flow ${esc(flow.name)}">${active ? "Running" : "Refresh"}</button></div>
            <div class="lin-card-facts">${tentative ? '<span class="lin-flow-candidate-label">Possible file link</span><span class="lin-card-sep">-</span>' : ""}${loaded}${target ? `<span class="lin-card-sep">-</span><span title="Flow output">${esc(target)}</span>` : ""}</div>
        </div>`;
    }
    colHtml.flows = flowH;

    // -- Upstreams --
    let upH = "";
    for (const u of upstreamNodes) {
        upH += `<div class="lin-card lin-upstream" data-lin-id="upstream-${u.id}"><div class="lin-card-hdr"><span class="lin-card-lbl">${esc(u.name)}</span>${u.refresh_day ? `<span class="lin-card-meta">${esc(u.refresh_day)}</span>` : ""}</div></div>`;
    }
    colHtml.upstreams = upH;
    if (htmlReport) colHtml.html_report = _lineageHtmlReportCard(data);

    const colCounts = { visuals: visCount, tables: tableNodes.length, sources: sourceNodes.length, flows: flowNodes.length, upstreams: upstreamNodes.length, html_report: 1 };
    for (let depth = 1; depth < sourceLayers.length; depth++) {
        colCounts[`mv_upstream_${depth}`] = (sourceLayers[depth] || []).length;
    }

    // Build grid
    const columnDefs = htmlReport
        ? _lineageHtmlColumnDefs(_lineageColumnDefs(colState, upstreamColumnDefs))
        : _lineageColumnDefs(colState, upstreamColumnDefs);
    const activeCols = columnDefs.filter(col => colHtml[col.key] || ["flows", "visuals", "tables"].includes(col.key));
    const gridCols = activeCols.map(() => "minmax(180px, 1fr)").join(" ");
    let gridH = "";
    for (const col of activeCols) {
        const empty = !colHtml[col.key];
        gridH += `<div class="lin-col" data-lin-col="${col.key}"><div class="lin-col-hdr">${col.label} <span class="lin-col-cnt">${colCounts[col.key] || 0}</span></div>${empty ? '<div class="lin-empty">None linked</div>' : colHtml[col.key]}</div>`;
    }

    const stLabel = data.report.archived ? "archived" : (data.report.status || "unknown");
    const flowDiagnostics = _flowDiagnosticsHtml(data, { payloadWarnings: flowPayloadWarnings });
    const flowsHiddenWarning = colState.flows ? "" : _flowsHiddenWarningHtml(data);
    if (_linSettleTimer !== null) {
        clearTimeout(_linSettleTimer);
        _linSettleTimer = null;
    }
    if (_linTransitionFrame !== null) {
        cancelAnimationFrame(_linTransitionFrame);
        _linTransitionFrame = null;
    }
    container.innerHTML = `
        <div class="lineage-report-header">
            <strong>${esc(data.report.name)}</strong>
            <span class="lineage-report-status lineage-report-status-${stLabel.replace(/\s+/g, "-")}">${stLabel}</span>
            ${data.report.owner ? `<span class="lineage-report-owner">${esc(data.report.owner)}</span>` : ""}
        </div>
        ${htmlReport ? _lineageHtmlReportHtml(data) : ""}
        ${flowsHiddenWarning}
        ${flowDiagnostics}
        <div class="lin-wrap" id="lin-wrap">
            <div class="lin-grid" id="lin-grid" style="grid-template-columns:${gridCols}">${gridH}</div>
            <svg class="lin-svg" id="lin-svg"></svg>
        </div>
        <div class="lin-edge-tooltip" id="lin-edge-tooltip" role="tooltip" hidden></div>
        <div class="lin-sample-popover" id="lin-sample-popover" role="dialog" aria-label="Cached PostgreSQL relation preview" hidden></div>
        <div class="lin-hint-bar">Hover or focus a connection to read its explanation. Click any node to trace its lineage. Scroll horizontally for deeper levels. Click empty space to reset.</div>
    `;

    _buildLinGraph(data, visualNodes, fieldsByTable, tableNodes, allSourceNodes, upstreamNodes);
    _bindLineageFlowDiagnosticActions(container, data, { payloadWarnings: flowPayloadWarnings });
    window._lineageBindTimer = setTimeout(() => {
        window._lineageBindTimer = null;
        _drawLinEdges();
        _bindLinInteractions();
    }, 60);
}

async function _showLineageSourceDetail(sourceId) {
    const id = parseInt(sourceId, 10);
    const container = document.getElementById("lineage-container");
    if (!container || isNaN(id)) return;

    const scriptPanel = document.getElementById("lineage-script-detail");
    if (scriptPanel) scriptPanel.remove();

    let panel = document.getElementById("lineage-source-detail");
    if (!panel) {
        panel = document.createElement("div");
        panel.id = "lineage-source-detail";
        panel.className = "source-detail-panel lineage-source-detail-panel";
        container.appendChild(panel);
    }
    panel.innerHTML = '<div class="lineage-source-detail-loading">Loading source details...</div>';

    try {
        const source = await api(`/api/sources/${id}`);
        const parsed = parseSourceName(source);
        const location = source.connection_info || parsed.fullLocation || source.name;
        const lastRefreshed = source.last_updated ? esc(formatCompactTimestamp(source.last_updated)) : "-";

        panel.innerHTML = `
            <div class="source-detail-header">
                <h2>${esc(parsed.shortName)}</h2>
                <button class="btn-outline" id="btn-close-lineage-source-detail">&times; Close</button>
            </div>
            <div class="detail-grid lineage-source-detail-grid">
                <div class="detail-item"><div class="detail-label">Type</div>${typeBadge(source.type)}</div>
                <div class="detail-item"><div class="detail-label">Status</div>${statusBadge(source.status)}</div>
                <div class="detail-item"><div class="detail-label">Last Refreshed</div><span class="lineage-exact-timestamp" title="${esc(source.last_updated || "")}">${lastRefreshed}</span></div>
                <div class="detail-item"><div class="detail-label">Rows</div>${rowCountHtml(source.row_count)}</div>
                <div class="detail-item"><div class="detail-label">Source Refresh</div><span style="color:var(--text)">${source.refresh_schedule ? 'Weekly - ' + esc(source.refresh_schedule) : "-"}</span></div>
                <div class="detail-item"><div class="detail-label">Owner</div><span style="color:var(--text)">${esc(source.owner) || "-"}</span></div>
                <div class="detail-item"><div class="detail-label">Upstream System</div><span style="color:var(--text)">${esc(source.upstream_name) || "-"}</span></div>
                <div class="detail-item"><div class="detail-label">Upstream Refresh</div><span style="color:var(--text)">${esc(source.upstream_refresh_day) || "-"}</span></div>
                <div class="detail-item" style="grid-column:1/-1"><div class="detail-label">Location</div><span style="color:var(--text-muted);word-break:break-all;font-size:0.78rem">${esc(location)} ${_viewPathBtn(location)}</span></div>
            </div>
            <h2>Freshness Rule</h2>
            ${_freshnessRuleFormHtml(source, { prefix: "lineage-freshness", wide: true })}
        `;

        panel.scrollIntoView({ behavior: "smooth", block: "nearest" });

        const closeBtn = panel.querySelector("#btn-close-lineage-source-detail");
        if (closeBtn) closeBtn.addEventListener("click", () => panel.remove());

        panel.querySelectorAll(".view-path-btn").forEach(btn => {
            btn.addEventListener("click", async (e) => {
                e.stopPropagation();
                const p = btn.dataset.path;
                try {
                    await apiPostJson("/api/scanner/open-path", { path: p });
                } catch (err) {
                    toast("Could not open path (only works on server machine)");
                }
            });
        });

        _bindFreshnessRuleForm(panel, source, {
            prefix: "lineage-freshness",
            afterChange: () => _showLineageSourceDetail(source.id),
        });
    } catch (err) {
        panel.innerHTML = `<div class="lineage-source-detail-loading" style="color:var(--red)">Failed to load source: ${esc(err.message)}</div>`;
    }
}

function _buildLinGraph(data, visualNodes, fieldsByTable, tableNodes, sourceNodes, upstreamNodes) {
    const fwd = new Map(), bwd = new Map(), svgEdges = [];
    const sourceById = new Map((data.sources || []).map(item => [Number(item.id), item]));
    const upstreamById = new Map((data.upstreams || []).map(item => [Number(item.id), item]));
    const insightsUnavailable = Boolean(data.edge_insights_unavailable);
    const noInsightNote = insightsUnavailable
        ? "The Pipeline Insights cache could not be read, so no explanation is available; review the server log."
        : "No cached explanation exists for this connection; run Pipeline explanations from Scanner.";
    const edgeMeta = (a, b, insight, fallback, explainable = false) => ({
        key: insight?.key || `${a}->${b}`,
        explainable: Boolean(explainable || insight),
        text: insight?.text || fallback || `${a} supplies data to ${b}.`,
        origin: insight?.origin || (insight ? "fallback" : "none"),
        confidence: insight?.confidence || null,
        generated_at: insight?.generated_at || null,
        stale: Boolean(insight?.stale),
        error_code: insight?.error_code || null,
    });
    function add(a, b, svg, tentative = false, insight = null, fallback = "", explainable = false) {
        if (!fwd.has(a)) fwd.set(a, new Set()); fwd.get(a).add(b);
        if (!bwd.has(b)) bwd.set(b, new Set()); bwd.get(b).add(a);
        if (svg) svgEdges.push({ from: a, to: b, tentative, ...edgeMeta(a, b, insight, fallback, explainable) });
    }
    // Field -> Visual (detail)
    for (const v of visualNodes) for (const fk of v.fields) add(`field-${fk}`, v.id, false);
    // Table -> Page (SVG)
    const ptDone = new Set();
    for (const v of visualNodes) for (const fk of v.fields) {
        const tbl = fk.split(".")[0];
        const k = `page-${v.page}|table-${tbl}`;
        if (!ptDone.has(k)) {
            ptDone.add(k);
            add(`table-${tbl}`, `page-${v.page}`, true, false, null,
                `The ${tbl} table supplies the fields used by visuals on the ${v.page} page: `
                + `${[...new Set(visualNodes.filter(x => x.page === v.page).flatMap(x => x.fields).filter(f => f.startsWith(`${tbl}.`)).map(f => f.split(".").slice(1).join(".")))].join(", ") || "no named fields"}.`);
        }
    }
    // Table -> Field (detail)
    for (const [tbl, fields] of fieldsByTable) for (const f of fields) add(`table-${tbl}`, f.id, false);
    // Source -> HTML report (SVG): the report reads the relation directly.
    const htmlReport = data.report?.kind === "html";
    for (const t of (htmlReport ? tableNodes : [])) if (t.source_id) {
        const source = sourceById.get(Number(t.source_id));
        add(`source-${t.source_id}`, "html-report", true, false, null,
            `${data.report.name || "This HTML report"} reads ${source?.name || t.name}: ${_lineageHtmlSourceEvidence(t)}.`);
    }
    // Source -> Table (SVG)
    for (const t of (htmlReport ? [] : tableNodes)) if (t.source_id) {
        const source = sourceById.get(Number(t.source_id));
        add(`source-${t.source_id}`, `table-${t.name}`, true, false, t.edge_insight,
            `The Power BI table ${t.name} is loaded from ${source?.name || `source ${t.source_id}`}`
            + `${(fieldsByTable.get(t.name) || []).length ? ` and exposes ${(fieldsByTable.get(t.name) || []).map(f => f.field).join(", ")}` : ""}. ${noInsightNote}`, true);
    }
    // Upstream dependency -> target source (upstream table -> MV) (SVG)
    for (const d of (data.source_deps || [])) {
        const from = sourceById.get(Number(d.depends_on_id));
        const to = sourceById.get(Number(d.source_id));
        add(`source-${d.depends_on_id}`, `source-${d.source_id}`, true, false, d.edge_insight,
            `PostgreSQL dependency discovery shows that ${to?.name || `source ${d.source_id}`} is built from `
            + `${from?.name || d.depends_on_name || `source ${d.depends_on_id}`}. ${noInsightNote}`, true);
    }
    // Flow -> target source (SVG)
    for (const flow of (data.flows || [])) {
        for (const sourceId of (flow.target_source_ids || [])) {
            const target = sourceById.get(Number(sourceId));
            add(`flow-${flow.id}`, `source-${sourceId}`, true, flow.executable === false);
            Object.assign(
                svgEdges[svgEdges.length - 1],
                edgeMeta(
                    `flow-${flow.id}`,
                    `source-${sourceId}`,
                    null,
                    `The Flow ${flow.name || `Flow ${flow.id}`} ${flow.executable === false ? "may load" : "loads"} `
                    + `${flow.target_kind === "file" ? `the file ${flow.target?.filename || flow.filename_template || "it produces"}` : `${[flow.sql_schema, flow.sql_table].filter(Boolean).join(".") || "its SQL output"}`}`
                    + ` into ${target?.name || `source ${sourceId}`}`
                    + `${flow.last_success_at ? `; last successful load ${timeAgo(flow.last_success_at)}` : "; it has never loaded successfully"}`
                    + `${flow.last_status ? ` (latest run ${String(flow.last_status).replaceAll("_", " ")})` : ""}.`
                    + `${flow.executable === false ? " This is a filename match only, not a confirmed link." : ""}`,
                ),
            );
        }
    }
    // Upstream system -> source (SVG)
    for (const s of sourceNodes) if (s.upstream_id) {
        const upstream = upstreamById.get(Number(s.upstream_id));
        add(`upstream-${s.upstream_id}`, `source-${s.id}`, true, false, null,
            `${s.name || `Source ${s.id}`} originates from the upstream system ${upstream?.name || `Upstream system ${s.upstream_id}`}`
            + `${upstream?.refresh_day ? `, which refreshes on ${upstream.refresh_day}` : ""}`
            + `${s.last_data_at ? `; the source last received data ${timeAgo(s.last_data_at)}` : ""}.`
            + " Upstream links are recorded manually under Sources, so no SQL-level explanation applies.");
    }

    window._linFwd = fwd;
    window._linBwd = bwd;
    window._linSvgEdges = svgEdges;
}

// Edge routing constants. Forward edges use monotone curves between distributed
// card ports, avoiding the shared vertical rails that made even sparse graphs
// look tangled. Same-column edges loop right; backward edges stay bounded.
const LIN_EDGE_RADIUS = 8;    // corner rounding on the two elbows
const LIN_EDGE_STUB = 8;      // keep channels clear of the column edges
const LIN_EDGE_LANE_GAP = 6;  // vertical clearance before two runs share a lane
const LIN_EDGE_LANE_MIN = 4;  // narrowest usable spacing between channels
const LIN_EDGE_PORT_GAP = 6;  // preferred spacing between ports on one card
const LIN_EDGE_BAND_PAD = 2.5; // clearance between a crossing and the cards beside it
const LIN_EDGE_BAND_MIN = 4;   // narrowest card gap an edge may cross through
const LIN_EDGE_BAND_FLOOR = 18; // how far below a column's last card crossings may fan out
const LIN_EDGE_ARROW = '<defs><marker id="lin-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto"><path d="M1,1.2 L7,4 L1,6.8 Z"/></marker></defs>';

let _linSettleTimer = null;
let _linTransitionFrame = null;

function _linScheduleRedraw() {
    _drawLinEdges();
    if (_linSettleTimer !== null) clearTimeout(_linSettleTimer);
    _linSettleTimer = setTimeout(() => {
        _linSettleTimer = null;
        _drawLinEdges();
    }, 380);
}

/** Vertical attach band: prefer the card header so edges aim at the title
 *  rather than at the middle of a long expanded body. */
function _linAnchorBand(el, rect) {
    const hdr = el.querySelector(":scope > .lin-card-hdr");
    let band = rect;
    if (hdr) {
        const hr = hdr.getBoundingClientRect();
        if (hr.height > 2) band = hr;
    }
    const y = band.top + band.height / 2;
    const inset = Math.min(3, band.height / 2);
    return { y, top: band.top + inset, bottom: band.bottom - inset };
}

function _linAnchorY(el, rect) { return _linAnchorBand(el, rect).y; }

function _linRound(n) { return Math.round(n * 10) / 10; }
function _linClamp(n, min, max) { return Math.min(Math.max(n, min), max); }

/** Emit a routed edge. The orthogonal branch remains available to the pure
 *  channel-packing tests, while the live forward router uses smooth fan curves. */
function _linEdgePath(e) {
    const x1 = _linRound(e.x1), y1 = _linRound(e.y1);
    const x2 = _linRound(e.x2), y2 = _linRound(e.y2);
    if (e.via && e.via.length) {
        // A multi-column edge fans through each gutter and crosses every
        // intermediate column flat, inside a gap that holds no card.
        let d = `M${x1},${y1}`;
        let cx = x1, cy = y1;
        for (const v of e.via) {
            const left = _linRound(v.left), right = _linRound(v.right), y = _linRound(v.y);
            d += _linGutterCurve(cx, cy, left, y) + ` L${right},${y}`;
            cx = right; cy = y;
        }
        return d + _linGutterCurve(cx, cy, x2, y2);
    }
    if (e.cx != null) {
        const cx = _linRound(e.cx);
        return `M${x1},${y1} C${cx},${y1} ${cx},${y2} ${x2},${y2}`;
    }
    if (Math.abs(y2 - y1) < 1.5) return `M${x1},${y1} L${x2},${y2}`;
    if (e.c1x != null && e.c2x != null) {
        const c1x = _linRound(e.c1x), c2x = _linRound(e.c2x);
        return `M${x1},${y1} C${c1x},${y1} ${c2x},${y2} ${x2},${y2}`;
    }
    if (e.xc == null || x2 - x1 < 4 * LIN_EDGE_RADIUS) {
        const mid = _linRound(e.bow == null ? (x1 + x2) / 2 : e.bow);
        return `M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`;
    }
    const xc = _linRound(Math.min(Math.max(e.xc, x1 + LIN_EDGE_RADIUS), x2 - LIN_EDGE_RADIUS));
    const r = _linRound(Math.min(LIN_EDGE_RADIUS, Math.abs(y2 - y1) / 2, xc - x1, x2 - xc));
    const dir = y2 > y1 ? 1 : -1;
    return `M${x1},${y1} L${_linRound(xc - r)},${y1}`
        + ` Q${xc},${y1} ${xc},${_linRound(y1 + dir * r)}`
        + ` L${xc},${_linRound(y2 - dir * r)}`
        + ` Q${xc},${y2} ${_linRound(xc + r)},${y2} L${x2},${y2}`;
}

/** Smooth monotone hop across one gutter. The curve leaves and arrives flat,
 *  so it never strays outside the rectangle spanned by its two endpoints. */
function _linGutterCurve(ax, ay, bx, by) {
    const x2 = _linRound(bx), y2 = _linRound(by);
    if (Math.abs(by - ay) < 1.5) return ` L${x2},${y2}`;
    const span = Math.max(0, bx - ax);
    const handle = _linClamp(span * 0.42, Math.min(18, span / 2), Math.min(96, span / 2));
    return ` C${_linRound(ax + handle)},${_linRound(ay)} ${_linRound(bx - handle)},${y2} ${x2},${y2}`;
}

/** Horizontal bands of one column that hold no card: the gaps between its
 *  stacked children and the open space below the last one. `floor` bounds
 *  that last band so crossings never leave the drawing. */
function _linColumnBands(rects, floor) {
    const sorted = rects.filter(r => r.bottom - r.top >= 2).sort((a, b) => a.top - b.top);
    const bands = [];
    let occupied = null;
    for (const r of sorted) {
        if (occupied !== null) {
            const top = occupied + LIN_EDGE_BAND_PAD, bottom = r.top - LIN_EDGE_BAND_PAD;
            if (bottom - top >= LIN_EDGE_BAND_MIN) bands.push({ top, bottom });
        }
        occupied = occupied === null ? r.bottom : Math.max(occupied, r.bottom);
    }
    const open = (occupied === null ? 0 : occupied) + LIN_EDGE_BAND_PAD;
    bands.push({ top: open, bottom: Math.max(open, floor == null ? open + LIN_EDGE_BAND_FLOOR : floor) });
    return bands;
}

/** Choose, for every column a multi-column edge must cross, the free band
 *  nearest to where a straight line would pass, then spread edges that share
 *  a band so they stay distinguishable. */
function _linAssignCrossings(edges, colBounds) {
    const groups = new Map();
    for (const e of edges) {
        e.via = [];
        for (let k = e.ci + 1; k < e.cj; k++) {
            const column = colBounds[k];
            if (!column) continue;
            const bands = column.bands && column.bands.length ? column.bands : null;
            const want = e.y1 + (e.y2 - e.y1) * (k - e.ci) / (e.cj - e.ci);
            let pick = null, pickIndex = -1, best = Infinity;
            (bands || []).forEach((band, index) => {
                const dist = want < band.top ? band.top - want : want > band.bottom ? want - band.bottom : 0;
                if (dist < best) { best = dist; pick = band; pickIndex = index; }
            });
            const y = pick ? _linClamp(want, pick.top, pick.bottom) : want;
            const via = { left: column.left, right: column.right, y, band: pick, ci: k };
            e.via.push(via);
            if (pick) {
                const key = `${k}:${pickIndex}`;
                if (!groups.has(key)) groups.set(key, []);
                groups.get(key).push({ edge: e, via, index: e.via.length - 1 });
            }
        }
    }
    for (const group of groups.values()) {
        if (group.length < 2) continue;
        // Order by the y each edge arrives from, so lanes do not cross inside the gap.
        group.sort((a, b) => {
            const ay = a.index ? a.edge.via[a.index - 1].y : a.edge.y1;
            const by = b.index ? b.edge.via[b.index - 1].y : b.edge.y1;
            return ay - by || a.edge.y2 - b.edge.y2 || String(a.edge.from).localeCompare(String(b.edge.from));
        });
        const band = group[0].via.band;
        const center = group.reduce((sum, g) => sum + g.via.y, 0) / group.length;
        const room = Math.max(0, Math.min(center - band.top, band.bottom - center));
        const step = Math.min(LIN_EDGE_PORT_GAP, 2 * room / (group.length - 1));
        group.forEach((g, i) => {
            g.via.y = _linClamp(center + (i - (group.length - 1) / 2) * step, band.top, band.bottom);
        });
    }
    return edges;
}

/** Give every vertical run in a gutter its own channel: greedily pack the runs
 *  into lanes (runs that do not overlap vertically reuse a lane), then spread
 *  the lanes evenly across the gap. */
function _linAssignChannels(group, gutterLeft, gutterRight) {
    const band = Math.max(0, gutterRight - gutterLeft - LIN_EDGE_STUB * 2);
    const slots = Math.max(1, Math.floor(band / LIN_EDGE_LANE_MIN));
    const laneEnd = [];
    group.sort((a, b) => Math.min(a.y1, a.y2) - Math.min(b.y1, b.y2));
    for (const e of group) {
        const top = Math.min(e.y1, e.y2), bottom = Math.max(e.y1, e.y2);
        let lane = laneEnd.findIndex(end => end + LIN_EDGE_LANE_GAP < top);
        if (lane === -1 && laneEnd.length < slots) {
            lane = laneEnd.length;
            laneEnd.push(bottom);
        } else if (lane === -1) {
            const firstFree = Math.min(...laneEnd);
            lane = laneEnd.indexOf(firstFree);
            laneEnd[lane] = Math.max(laneEnd[lane], bottom);
        } else {
            laneEnd[lane] = Math.max(laneEnd[lane], bottom);
        }
        e.lane = lane;
    }
    if (band <= LIN_EDGE_LANE_MIN) {
        for (const e of group) e.xc = (gutterLeft + gutterRight) / 2;
        return;
    }
    const used = laneEnd.length;
    for (const e of group) {
        e.xc = gutterLeft + LIN_EDGE_STUB + band * (e.lane + 1) / (used + 1);
    }
}

/** Spread fan-in/fan-out edges across the available header band. */
function _linAssignPorts(edges) {
    function assign(key, port, minKey, maxKey, farPort, tieKey) {
        const groups = new Map();
        for (const e of edges) {
            if (!groups.has(e[key])) groups.set(e[key], []);
            groups.get(e[key]).push(e);
        }
        for (const group of groups.values()) {
            if (group.length < 2) continue;
            group.sort((a, b) => a[farPort] - b[farPort]
                || String(a[tieKey]).localeCompare(String(b[tieKey])));
            const center = group.reduce((sum, e) => sum + e[port], 0) / group.length;
            const min = Math.max(...group.map(e => e[minKey]));
            const max = Math.min(...group.map(e => e[maxKey]));
            const room = Math.max(0, Math.min(center - min, max - center));
            const step = Math.min(LIN_EDGE_PORT_GAP, 2 * room / (group.length - 1));
            group.forEach((e, i) => {
                const offset = (i - (group.length - 1) / 2) * step;
                e[port] = _linClamp(center + offset, e[minKey], e[maxKey]);
            });
        }
    }
    assign("from", "y1", "y1min", "y1max", "y2", "to");
    assign("to", "y2", "y2min", "y2max", "y1", "from");
    return edges;
}

/** Pack vertically overlapping curves into conflict lanes. */
function _linAssignCurveLanes(group) {
    const laneEnd = [];
    group.sort((a, b) => Math.min(a.y1, a.y2) - Math.min(b.y1, b.y2));
    for (const e of group) {
        const top = Math.min(e.y1, e.y2), bottom = Math.max(e.y1, e.y2);
        let lane = laneEnd.findIndex(end => end + LIN_EDGE_LANE_GAP < top);
        if (lane === -1) {
            lane = laneEnd.length;
            laneEnd.push(bottom);
        } else {
            laneEnd[lane] = Math.max(laneEnd[lane], bottom);
        }
        e.lane = lane;
    }
    return laneEnd.length;
}

/** Pure edge router. All inputs and column bounds use the SVG coordinate space. */
function _linRouteEdges(edges, colBounds) {
    _linAssignPorts(edges);

    const byCurvePair = new Map();
    const crossing = [];
    for (const e of edges) {
        delete e.xc;
        delete e.cx;
        delete e.bow;
        delete e.c1x;
        delete e.c2x;
        delete e.lane;
        delete e.via;
        if (e.cj > e.ci + 1) {
            crossing.push(e);
        } else if (e.cj > e.ci) {
            const span = Math.max(0, e.x2 - e.x1);
            const handle = _linClamp(
                span * (e.cj === e.ci + 1 ? 0.42 : 0.24),
                Math.min(18, span / 2),
                Math.min(96, span / 2),
            );
            e.c1x = e.x1 + handle;
            e.c2x = e.x2 - handle;
        } else {
            const key = `${e.ci}:${e.cj}`;
            if (!byCurvePair.has(key)) byCurvePair.set(key, []);
            byCurvePair.get(key).push(e);
        }
    }

    _linAssignCrossings(crossing, colBounds);

    for (const group of byCurvePair.values()) {
        const lanes = _linAssignCurveLanes(group);
        for (const e of group) {
            if (e.ci === e.cj) {
                const column = colBounds[e.ci];
                if (!column) continue;
                const gutterRight = colBounds[e.ci + 1]?.left ?? column.right + 24;
                const gutterBand = Math.max(0, gutterRight - column.right);
                const band = Math.max(0, gutterBand - LIN_EDGE_STUB * 2);
                const spacing = Math.min(LIN_EDGE_LANE_MIN, band / (lanes + 1));
                const minCx = column.right + LIN_EDGE_STUB;
                const maxCx = Math.max(minCx, column.right + gutterBand - LIN_EDGE_STUB);
                e.cx = _linClamp(minCx + e.lane * spacing, minCx, maxCx);
            } else {
                const minX = Math.min(e.x1, e.x2), maxX = Math.max(e.x1, e.x2);
                const minBow = minX + LIN_EDGE_RADIUS, maxBow = maxX - LIN_EDGE_RADIUS;
                const centered = (e.x1 + e.x2) / 2 + (e.lane - (lanes - 1) / 2) * 10;
                e.bow = minBow <= maxBow
                    ? _linClamp(centered, minBow, maxBow)
                    : (e.x1 + e.x2) / 2;
            }
        }
    }
    return edges;
}

function _drawLinEdges() {
    const svg = document.getElementById("lin-svg");
    const wrap = document.getElementById("lin-wrap");
    if (!svg || !wrap) return;
    _linHideEdgeTooltip();
    const wr = wrap.getBoundingClientRect();
    const ox = wrap.scrollLeft - wr.left, oy = wrap.scrollTop - wr.top;
    svg.innerHTML = LIN_EDGE_ARROW;
    svg.setAttribute("width", wrap.scrollWidth);
    svg.setAttribute("height", wrap.scrollHeight);

    // Column bounds define the routing gutters.
    const colEls = [...wrap.querySelectorAll(".lin-col")].filter(c => c.offsetParent !== null);
    const colIndex = new Map();
    const floor = wrap.scrollHeight - LIN_EDGE_BAND_PAD;
    const colBounds = colEls.map((c, i) => {
        colIndex.set(c, i);
        const r = c.getBoundingClientRect();
        const rects = [...c.children].map(child => child.getBoundingClientRect())
            .filter(cr => cr.width >= 2)
            .map(cr => ({ top: cr.top + oy, bottom: cr.bottom + oy }));
        return { left: r.left + ox, right: r.right + ox, bands: _linColumnBands(rects, floor) };
    });

    const highlighted = window._linHL || null;
    const edges = [];
    for (const e of (window._linSvgEdges || [])) {
        // While a lineage is traced, everything off the path is collapsed to
        // zero height - drawing those edges only adds invisible clutter.
        if (highlighted && !(highlighted.has(e.from) && highlighted.has(e.to))) continue;
        const fromEl = wrap.querySelector(`[data-lin-id="${CSS.escape(e.from)}"]`);
        const toEl = wrap.querySelector(`[data-lin-id="${CSS.escape(e.to)}"]`);
        if (!fromEl || !toEl) continue;
        const fc = fromEl.closest(".lin-col"), tc = toEl.closest(".lin-col");
        if (!fc || !tc || fc.offsetParent === null || tc.offsetParent === null) continue;
        const fr = fromEl.getBoundingClientRect(), tr = toEl.getBoundingClientRect();
        if (fr.width < 2 || tr.width < 2 || fr.height < 2 || tr.height < 2) continue;
        const ci = colIndex.get(fc), cj = colIndex.get(tc);
        const fromBand = _linAnchorBand(fromEl, fr);
        const toBand = _linAnchorBand(toEl, tr);
        edges.push({
            from: e.from, to: e.to, hl: !!highlighted, tentative: !!e.tentative,
            key: e.key, text: e.text, origin: e.origin,
            confidence: e.confidence, generated_at: e.generated_at, stale: e.stale,
            error_code: e.error_code, explainable: e.explainable,
            x1: fr.right + ox, y1: fromBand.y + oy,
            x2: (ci === cj ? tr.right : tr.left) + ox, y2: toBand.y + oy,
            y1min: fromBand.top + oy, y1max: fromBand.bottom + oy,
            y2min: toBand.top + oy, y2max: toBand.bottom + oy,
            ci, cj,
        });
    }

    _linRouteEdges(edges, colBounds);

    for (const e of edges) {
        const halo = document.createElementNS("http://www.w3.org/2000/svg", "path");
        halo.setAttribute("d", _linEdgePath(e));
        halo.setAttribute("class", e.hl ? "lin-edge-halo lin-edge-halo-hl" : "lin-edge-halo");
        svg.appendChild(halo);

        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("d", _linEdgePath(e));
        path.setAttribute("class", ["lin-edge", e.hl ? "lin-edge-hl" : "", e.tentative ? "lin-edge-tentative" : ""].filter(Boolean).join(" "));
        if (e.hl) path.setAttribute("marker-end", "url(#lin-arrow)");
        path.dataset.from = e.from; path.dataset.to = e.to;
        svg.appendChild(path);

        // The visible stroke remains visually light.  A separate transparent
        // path supplies a forgiving pointer and keyboard target.
        const hit = document.createElementNS("http://www.w3.org/2000/svg", "path");
        hit.setAttribute("d", _linEdgePath(e));
        hit.setAttribute("class", "lin-edge-hit");
        hit.setAttribute("tabindex", "0");
        hit.setAttribute("aria-label", e.text);
        hit.dataset.edgeKey = e.key;
        hit.dataset.edgeText = e.text;
        hit.dataset.edgeOrigin = e.origin || "fallback";
        if (e.confidence) hit.dataset.edgeConfidence = e.confidence;
        if (e.generated_at) hit.dataset.edgeGeneratedAt = e.generated_at;
        hit.dataset.edgeStale = e.stale ? "true" : "false";
        if (e.error_code) hit.dataset.edgeError = e.error_code;
        hit.dataset.edgeExplainable = e.explainable ? "true" : "false";
        svg.appendChild(hit);
    }
}

function _linHideEdgeTooltip() {
    const tooltip = document.getElementById("lin-edge-tooltip");
    if (!tooltip) return;
    tooltip.hidden = true;
    tooltip.removeAttribute("data-edge-key");
}

function _linPositionFloating(element, rect, pointer = null) {
    if (!element || !rect) return;
    const margin = 10;
    const desiredLeft = pointer ? pointer.clientX + 14 : rect.left + rect.width / 2;
    const desiredTop = pointer ? pointer.clientY + 16 : rect.bottom + 8;
    element.style.left = `${Math.max(margin, Math.min(desiredLeft, window.innerWidth - element.offsetWidth - margin))}px`;
    element.style.top = `${Math.max(margin, Math.min(desiredTop, window.innerHeight - element.offsetHeight - margin))}px`;
}

/** One-line provenance so an analyst can tell validated AI text from a
 *  definition-derived fallback, and see why the AI text is missing. */
function _linEdgeProvenance(dataset) {
    const origin = dataset.edgeOrigin || "none";
    if (origin === "ai") {
        const when = dataset.edgeGeneratedAt ? `, generated ${timeAgo(dataset.edgeGeneratedAt)}` : "";
        const stale = dataset.edgeStale === "true" ? " · definition changed since; rerun Pipeline explanations" : "";
        return `Local AI explanation, ${dataset.edgeConfidence || "unrated"} confidence${when}${stale}`;
    }
    if (origin === "fallback") {
        const reason = String(dataset.edgeError || "").replaceAll("_", " ");
        return `Derived from the stored definition; no validated AI explanation${reason ? ` (${reason})` : ""}`;
    }
    if (dataset.edgeExplainable === "true") {
        return "No cached explanation yet; run Pipeline explanations from Scanner to generate one";
    }
    return "Structural link only; this connection type has no SQL or Power Query definition to explain";
}

function _linShowEdgeTooltip(hit, event = null) {
    const tooltip = document.getElementById("lin-edge-tooltip");
    if (!tooltip || !hit?.dataset.edgeText) return;
    tooltip.textContent = hit.dataset.edgeText;
    const meta = document.createElement("div");
    meta.className = "lin-edge-tooltip-meta";
    meta.textContent = _linEdgeProvenance(hit.dataset);
    tooltip.appendChild(meta);
    tooltip.dataset.edgeKey = hit.dataset.edgeKey || "";
    tooltip.hidden = false;
    _linPositionFloating(tooltip, hit.getBoundingClientRect(), event);
}

function _linSampleCell(value) {
    if (value === null) return '<span class="lin-sample-null">NULL</span>';
    if (typeof value === "object") {
        try { return esc(JSON.stringify(value)); } catch (_) { return esc(String(value)); }
    }
    return esc(String(value));
}

function _linSampleHtml(sample) {
    const columns = Array.isArray(sample.columns) ? sample.columns : [];
    const rows = Array.isArray(sample.rows) ? sample.rows : [];
    const identity = [sample.server_name, sample.database_name, sample.schema_name, sample.relation_name]
        .filter(Boolean).join(" / ");
    const statusBits = [
        sample.unordered ? "Unordered sample" : "",
        sample.sampled_at ? `Captured ${formatDate(sample.sampled_at)}` : "No successful capture",
        sample.stale ? "Stale: latest attempt failed" : "",
        sample.truncated ? "Payload truncated" : "",
        sample.error_message || "",
    ].filter(Boolean);
    let body = '<div class="lin-sample-empty">No cached rows were returned.</div>';
    if (columns.length) {
        const header = columns.map(column => `<th title="${esc(column.type || "unknown")}">${esc(column.name || "")}`
            + `<span>${esc(column.type || "unknown")}</span></th>`).join("");
        const dataRows = rows.map(row => `<tr>${columns.map((_, index) => `<td>${_linSampleCell(row?.[index])}</td>`).join("")}</tr>`).join("");
        body = `<div class="lin-sample-scroll"><table><thead><tr>${header}</tr></thead><tbody>${dataRows}</tbody></table></div>`;
    }
    return `<div class="lin-sample-head"><strong>${esc(sample.schema_name || "")}.${esc(sample.relation_name || "")}</strong>`
        + '<button type="button" class="lin-sample-close" aria-label="Close preview">&times;</button></div>'
        + `<div class="lin-sample-identity">${esc(identity)}</div>`
        + `<div class="lin-sample-status">${statusBits.map(bit => `<span>${esc(bit)}</span>`).join("")}</div>${body}`;
}

function _linPositionSample(popover, card) {
    if (!popover || !card) return;
    const rect = card.getBoundingClientRect();
    popover.hidden = false;
    const margin = 12;
    let left = rect.right + 10;
    if (left + popover.offsetWidth > window.innerWidth - margin) left = rect.left - popover.offsetWidth - 10;
    popover.style.left = `${Math.max(margin, left)}px`;
    popover.style.top = `${Math.max(margin, Math.min(rect.top, window.innerHeight - popover.offsetHeight - margin))}px`;
}

function _bindLinInsightInteractions(wrap) {
    const tooltip = document.getElementById("lin-edge-tooltip");
    const popover = document.getElementById("lin-sample-popover");
    if (!tooltip || !popover) return;
    if (!(window._linSampleCache instanceof Map)) window._linSampleCache = new Map();
    let sampleTimer = null;
    let closeTimer = null;

    const hideSample = () => {
        if (sampleTimer !== null) clearTimeout(sampleTimer);
        sampleTimer = null;
        popover.hidden = true;
        delete popover.dataset.sourceId;
    };
    const deferHideSample = () => {
        if (closeTimer !== null) clearTimeout(closeTimer);
        closeTimer = setTimeout(hideSample, 180);
    };
    const cancelHideSample = () => {
        if (closeTimer !== null) clearTimeout(closeTimer);
        closeTimer = null;
    };
    const requestSample = card => {
        if (!card) return;
        if (sampleTimer !== null) clearTimeout(sampleTimer);
        sampleTimer = setTimeout(async () => {
            const sourceId = card.dataset.linSampleSource;
            popover.dataset.sourceId = sourceId;
            popover.innerHTML = '<div class="lin-sample-loading">Loading cached preview...</div>';
            _linPositionSample(popover, card);
            try {
                let sample = window._linSampleCache.get(sourceId);
                if (!sample) {
                    sample = await api(`/api/pipeline-insights/sources/${encodeURIComponent(sourceId)}/sample`);
                    window._linSampleCache.set(sourceId, sample);
                }
                if (popover.dataset.sourceId !== sourceId) return;
                popover.innerHTML = _linSampleHtml(sample);
            } catch (err) {
                if (popover.dataset.sourceId !== sourceId) return;
                popover.innerHTML = '<div class="lin-sample-head"><strong>Cached preview unavailable</strong>'
                    + '<button type="button" class="lin-sample-close" aria-label="Close preview">&times;</button></div>'
                    + `<div class="lin-sample-empty">${esc(err.message)}</div>`;
            }
            _linPositionSample(popover, card);
        }, 240);
    };

    wrap.addEventListener("pointerover", event => {
        const hit = event.target.closest?.(".lin-edge-hit");
        if (hit) _linShowEdgeTooltip(hit, event);
        const card = event.target.closest?.("[data-lin-sample-source]");
        if (card && !card.contains(event.relatedTarget)) {
            cancelHideSample();
            requestSample(card);
        }
    });
    wrap.addEventListener("pointermove", event => {
        const hit = event.target.closest?.(".lin-edge-hit");
        if (hit && tooltip.dataset.edgeKey === hit.dataset.edgeKey) _linShowEdgeTooltip(hit, event);
    });
    wrap.addEventListener("pointerout", event => {
        if (event.target.closest?.(".lin-edge-hit")) _linHideEdgeTooltip();
        const card = event.target.closest?.("[data-lin-sample-source]");
        if (card && !card.contains(event.relatedTarget)) deferHideSample();
    });
    wrap.addEventListener("focusin", event => {
        const hit = event.target.closest?.(".lin-edge-hit");
        if (hit) _linShowEdgeTooltip(hit);
        const card = event.target.closest?.("[data-lin-sample-source]");
        if (card) { cancelHideSample(); requestSample(card); }
    });
    wrap.addEventListener("focusout", event => {
        if (event.target.closest?.(".lin-edge-hit")) _linHideEdgeTooltip();
        if (event.target.closest?.("[data-lin-sample-source]")) deferHideSample();
    });
    popover.addEventListener("pointerenter", cancelHideSample);
    popover.addEventListener("pointerleave", deferHideSample);
    popover.addEventListener("click", event => {
        if (event.target.closest(".lin-sample-close")) hideSample();
    });
}

function _bindLinInteractions() {
    const wrap = document.getElementById("lin-wrap");
    if (!wrap) return;
    _bindLinInsightInteractions(wrap);
    wrap.querySelectorAll("[data-lin-refresh-flow]").forEach(button => {
        button.addEventListener("click", async event => {
            event.preventDefault();
            event.stopPropagation();
            if (button.disabled) return;
            const flowId = Number(button.dataset.linRefreshFlow);
            const flow = (window._lineageData?.flows || []).find(item => item.id === flowId);
            button.disabled = true;
            button.textContent = "Queueing...";
            try {
                await apiPost(`/api/flows/${flowId}/run`);
                if (flow) {
                    flow.has_active_run = true;
                    flow.last_status = "queued";
                }
                toast(`Flow refresh queued${flow?.name ? ` for ${flow.name}` : ""}.`);
                if (window._lineageData) _renderLineageDiagram(window._lineageData);
            } catch (err) {
                button.disabled = false;
                button.textContent = "Refresh";
                toast("Flow refresh was not queued: " + err.message);
            }
        });
    });
    wrap.querySelectorAll("[data-lin-refresh-mv]").forEach(button => {
        button.addEventListener("click", async event => {
            event.preventDefault();
            event.stopPropagation();
            if (button.disabled) return;
            const sourceId = Number(button.dataset.linRefreshMv);
            const source = (window._lineageData?.sources || []).find(item => item.id === sourceId);
            if (!source?.postgres_ref) {
                toast("Materialized view refresh is unavailable because its PostgreSQL name could not be resolved.");
                return;
            }
            button.disabled = true;
            button.textContent = "Refreshing...";
            try {
                await apiPost(`/api/materialized-views/${sourceId}/refresh`);
                toast(`Materialized view ${source.name} refreshed. Freshness updates on the next probe.`);
            } catch (err) {
                toast("Materialized view refresh failed: " + err.message);
            } finally {
                button.disabled = false;
                button.textContent = "Refresh";
            }
        });
    });
    // Expand/collapse
    wrap.querySelectorAll("[data-lin-toggle]").forEach(toggle => {
        toggle.addEventListener("click", (e) => {
            e.stopPropagation();
            const card = toggle.closest(".lin-subgroup") || toggle.closest(".lin-card");
            if (!card) return;
            card.classList.toggle("expanded");
            _linScheduleRedraw();
        });
    });
    // Click to highlight and collapse
    wrap.querySelectorAll("[data-lin-id]").forEach(node => {
        node.addEventListener("click", (e) => {
            if (e.target.closest("[data-lin-toggle]") && !e.target.closest(".lin-subrow")) return;
            // Don't trigger highlight when clicking inside an expanded card body (let inner interactions work)
            if (node.classList.contains("expanded") && e.target.closest(".lin-card-body") && !e.target.closest(".lin-subrow")) return;
            e.stopPropagation();
            const id = node.dataset.linId;
            if (id.startsWith("source-")) _showLineageSourceDetail(id.replace("source-", ""));
            if (node.classList.contains("lin-highlighted")) { _resetLinHL(); return; }
            const connected = _traceLinLineage(id);
            window._linHL = connected;
            // Hide SVG immediately so stale edges don't show during transition
            const svg = document.getElementById("lin-svg");
            if (svg) svg.style.opacity = "0";
            wrap.querySelectorAll("[data-lin-id]").forEach(n => {
                const c = connected.has(n.dataset.linId);
                n.classList.toggle("lin-highlighted", c);
                n.classList.toggle("lin-dimmed", !c);
            });
            // Mark columns that have no highlighted cards
            wrap.querySelectorAll(".lin-col").forEach(col => {
                const hasHL = col.querySelector(".lin-highlighted");
                col.classList.toggle("lin-col-empty", !hasHL);
            });
            // Auto-expand groups with highlighted items
            wrap.querySelectorAll(".lin-card, .lin-subgroup").forEach(card => {
                if (card.querySelector(".lin-highlighted")) card.classList.add("expanded");
            });
            // Redraw edges after collapse transition finishes
            setTimeout(() => {
                _drawLinEdges();
                // Fade SVG back in
                if (svg) { svg.style.transition = "opacity 0.2s ease"; svg.style.opacity = "1"; }
            }, 380);
        });
    });
    wrap.addEventListener("click", (e) => { if (!e.target.closest("[data-lin-id]")) _resetLinHL(); });
    const grid = wrap.querySelector(".lin-grid");
    if (grid) {
        grid.addEventListener("transitionend", (event) => {
            if (event.propertyName !== "max-height") return;
            if (_linSettleTimer !== null) {
                clearTimeout(_linSettleTimer);
                _linSettleTimer = null;
            }
            if (_linTransitionFrame !== null) cancelAnimationFrame(_linTransitionFrame);
            _linTransitionFrame = requestAnimationFrame(() => {
                _linTransitionFrame = null;
                _drawLinEdges();
            });
        });
    }
    if (window._linResize) window.removeEventListener("resize", window._linResize);
    window._linResize = () => _drawLinEdges();
    window.addEventListener("resize", window._linResize);
}

function _traceLinLineage(startId) {
    const fwd = window._linFwd, bwd = window._linBwd;
    if (!fwd || !bwd) return new Set([startId]);
    const visited = new Set();
    // Forward (toward consumers/right)
    const q1 = [startId];
    while (q1.length) { const c = q1.shift(); if (visited.has(c)) continue; visited.add(c); const n = fwd.get(c); if (n) for (const x of n) if (!visited.has(x)) q1.push(x); }
    // Backward (toward producers/left) - separate seen set so startId gets reprocessed
    const bwdSeen = new Set();
    const q2 = [startId];
    while (q2.length) { const c = q2.shift(); if (bwdSeen.has(c)) continue; bwdSeen.add(c); visited.add(c); const n = bwd.get(c); if (n) for (const x of n) if (!bwdSeen.has(x)) q2.push(x); }
    // Include parent containers
    for (const id of [...visited]) {
        if (id.startsWith("visual-")) {
            const el = document.querySelector(`[data-lin-id="${CSS.escape(id)}"]`);
            if (el) { const p = el.closest(".lin-card[data-lin-id^='page-']"); if (p) visited.add(p.dataset.linId); }
        }
        if (id.startsWith("field-")) {
            const tbl = id.replace("field-", "").split(".")[0];
            visited.add(`table-${tbl}`);
        }
    }
    return visited;
}

function _resetLinHL() {
    const wrap = document.getElementById("lin-wrap");
    if (!wrap) return;
    // Hide SVG during layout shift
    const svg = document.getElementById("lin-svg");
    if (svg) svg.style.opacity = "0";
    window._linHL = null;
    wrap.querySelectorAll("[data-lin-id]").forEach(n => n.classList.remove("lin-highlighted", "lin-dimmed"));
    wrap.querySelectorAll(".lin-col").forEach(col => col.classList.remove("lin-col-empty"));
    // Redraw edges after expand transition finishes
    setTimeout(() => {
        _drawLinEdges();
        if (svg) { svg.style.transition = "opacity 0.2s ease"; svg.style.opacity = "1"; }
    }, 380);
}


// Full label map - includes removed legacy types so existing links still
// render with a friendly badge. New links only offer LINKABLE_ENTITY_TYPE_LABELS.
const ENTITY_TYPE_LABELS = {
    report: "Report",
    source: "Data Source",
    script: "Script",
    upstream_system: "Upstream System",
    scheduled_task: "Scheduled Task",
};

const LINKABLE_ENTITY_TYPE_LABELS = {
    report: "Report",
    source: "Data Source",
    upstream_system: "Upstream System",
};

function _emailPersonById(personId) {
    return (window._emailPeople || []).find(p => String(p.id) === String(personId));
}

function _emailScheduleForPerson(personId) {
    return window._emailSchedulesByPerson?.get(String(personId)) || null;
}

function _emailScheduleModalHtml(person, schedule) {
    const s = schedule || {};
    const contentTypes = new Set(["alerts"]);
    const recurrence = s.recurrence === "daily" ? "daily" : "weekdays";
    const nextRun = s.next_run_at ? formatDate(s.next_run_at) : "-";
    const lastSent = s.last_sent_at ? formatDate(s.last_sent_at) : "-";
    return `
        <div class="email-schedule-overlay" id="email-schedule-overlay">
            <div class="email-schedule-dialog" role="dialog" aria-modal="true" aria-labelledby="email-schedule-title">
                <div class="email-schedule-dialog-head">
                    <div>
                        <h2 id="email-schedule-title">Schedule ${esc(person.name)}</h2>
                        <p>${person.email ? esc(person.email) : "No email mapped"}</p>
                    </div>
                    <button class="btn-outline" id="email-schedule-close">&times; Close</button>
                </div>
                <label class="email-scheduler-toggle email-schedule-enabled-row">
                    <input type="checkbox" id="email-profile-schedule-enabled" ${s.enabled ? "checked" : ""}>
                    <span>Enabled</span>
                </label>
                <div class="email-schedule-dialog-grid">
                    <label class="email-scheduler-field">Frequency
                        <select id="email-profile-schedule-recurrence">
                            <option value="daily" ${recurrence === "daily" ? "selected" : ""}>Daily</option>
                            <option value="weekdays" ${recurrence === "weekdays" ? "selected" : ""}>Week-days only</option>
                        </select>
                    </label>
                    <label class="email-scheduler-field">Hour
                        <input type="time" id="email-profile-schedule-time" step="3600" value="${esc(s.send_time || "09:00")}">
                    </label>
                    <div class="email-scheduler-field email-schedule-content-field">
                        <span>Send</span>
                        <div class="email-schedule-content-options">
                            <label><input type="checkbox" class="email-profile-schedule-content" value="alerts" checked disabled> Active alerts</label>
                        </div>
                    </div>
                </div>
                <div class="email-scheduler-footer">
                    <div class="email-scheduler-meta">
                        <span>Next: <strong>${esc(nextRun)}</strong></span>
                        <span>Last sent: <strong>${esc(lastSent)}</strong></span>
                        ${s.last_error ? `<span class="email-scheduler-error" title="${esc(s.last_error)}">Last error: ${esc(s.last_error)}</span>` : ""}
                    </div>
                    <div class="email-scheduler-actions">
                        <button class="btn-outline" id="email-schedule-cancel">Cancel</button>
                        <button class="btn-new-task" id="email-schedule-save">Save Schedule</button>
                    </div>
                </div>
            </div>
        </div>
    `;
}

async function _openEmailScheduleModal(personId) {
    const person = _emailPersonById(personId);
    if (!person) return;
    let schedule = _emailScheduleForPerson(personId);
    if (!schedule) {
        schedule = await api(`/api/email-schedules/people/${personId}`);
        window._emailSchedulesByPerson?.set(String(personId), schedule);
    }
    const existing = document.getElementById("email-schedule-overlay");
    if (existing) existing.remove();
    const wrapper = document.createElement("div");
    wrapper.innerHTML = _emailScheduleModalHtml(person, schedule);
    document.body.appendChild(wrapper.firstElementChild);

    const overlay = document.getElementById("email-schedule-overlay");
    const close = () => overlay?.remove();
    overlay.addEventListener("click", (e) => {
        if (e.target === overlay) close();
    });
    document.getElementById("email-schedule-close")?.addEventListener("click", close);
    document.getElementById("email-schedule-cancel")?.addEventListener("click", close);

    const saveBtn = document.getElementById("email-schedule-save");
    saveBtn?.addEventListener("click", async () => {
        const enabled = document.getElementById("email-profile-schedule-enabled")?.checked || false;
        const contentTypes = [...document.querySelectorAll(".email-profile-schedule-content:checked")].map(el => el.value);
        if (contentTypes.length === 0) {
            toast("Alert summaries must remain selected");
            return;
        }
        if (enabled && !person.email) {
            toast("Save an email address before enabling the schedule");
            return;
        }
        const body = {
            enabled,
            recurrence: document.getElementById("email-profile-schedule-recurrence")?.value || "weekdays",
            send_time: document.getElementById("email-profile-schedule-time")?.value || "09:00",
            content_types: contentTypes,
        };
        saveBtn.disabled = true;
        try {
            const updated = await apiPut(`/api/email-schedules/people/${personId}`, body);
            window._emailSchedulesByPerson?.set(String(personId), updated);
            toast("Email schedule saved");
            close();
            await navigate("email");
        } catch (err) {
            saveBtn.disabled = false;
            toast("Failed to save schedule: " + err.message);
        }
    });
}

function bindEmailProfileSchedules() {
    if (window._emailScheduleDelegated) return;
    window._emailScheduleDelegated = true;
    document.addEventListener("click", (event) => {
        const target = event.target && event.target.closest ? event.target : event.target?.parentElement;
        const btn = target?.closest(".email-schedule-person");
        if (!btn) return;
        event.preventDefault();
        _openEmailScheduleModal(btn.dataset.personId);
    });
}

window.openEmailScheduleModal = _openEmailScheduleModal;

// ── Event Log Page ──

async function renderEventLog() {
    const events = await api("/api/eventlog");
    const cols = [
        { key: "created_at", label: "When", width: COL_W.md, render: e => `<span title="${esc(e.created_at || "")}">${timeAgo(e.created_at)}</span>` },
        { key: "actor", label: "User", width: COL_W.sm, render: e => e.actor ? `<span style="color:var(--accent)">${esc(e.actor)}</span>` : '<span style="color:var(--text-dim)">system</span>' },
        { key: "entity_type", label: "Type", width: COL_W.sm, render: e => `<span class="eventlog-type-badge type-${esc(e.entity_type)}">${esc(e.entity_type)}</span>` },
        { key: "entity_name", label: "Entity", width: COL_W.lg, render: e => esc(e.entity_name) || `#${e.entity_id || "-"}` },
        { key: "action", label: "Action", width: COL_W.sm, render: e => `<span class="eventlog-action action-${esc(e.action)}">${esc(e.action)}</span>` },
        { key: "detail", label: "Detail", width: COL_W.xl, render: e => esc(e.detail) || "" },
    ];

    return `
        <div class="page-header">
            <h1>Event Log</h1>
            <span class="subtitle">${events.length} events</span>
        </div>
        ${dataTable("dt-eventlog", cols, events)}
    `;
}

function bindEventLogPage() {
    bindDataTables();
}


// ── FAQ Page ──

const FAQ_ITEMS = [
    {
        q: "What does this platform do?",
        a: "The data governance panel automatically discovers Power BI reports and their data sources, monitors data freshness, flags issues, and gives the BI team a single place to manage data quality and accountability."
    },
    {
        q: "Where does the data come from?",
        a: "The scanner reads .pbix files and TMDL exports from a shared folder you configure (DG_TMDL_ROOT). It extracts all tables, data sources, measures, and columns automatically. It also scans PostgreSQL materialized view dependencies and pg_cron schedules."
    },
    {
        q: "What data source types are supported?",
        a: "SQL Server, PostgreSQL, MySQL, Oracle, CSV files, Excel workbooks, SharePoint lists, web sources, and folder-based imports. The scanner identifies the type from the Power Query M expression in each report."
    },
    {
        q: "How does freshness monitoring work?",
        a: "After a scan, the prober checks when each data source was last updated. PostgreSQL sources are probed directly via track_commit_timestamp. Sources are classified as Healthy or Degraded based on per-source freshness rules you set. Sources without a rule are not monitored - set a rule from the source detail panel to enable tracking."
    },
    {
        q: "What are Report Owner and Business Owner?",
        a: "These are metadata tables inside each Power BI report. Report Owner is typically the developer or analyst who maintains the report. Business Owner is the stakeholder accountable for the data. Both are extracted automatically during scans. You can also assign owners manually from Users."
    },
    {
        q: "How do alerts work?",
        a: "Alerts are auto-generated when sources become stale, go offline, have broken references, or have changed queries. Each alert can be assigned to an owner, acknowledged, or resolved with a reason."
    },
    {
        q: "What is the Lineage view?",
        a: "Lineage shows the full dependency chain as a horizontal DAG: Visuals, Tables, Sources, every upstream source level, and Flows. Select a report to see exactly which sources feed each visual, how materialized views depend on one another, and which Flows refresh the data."
    },
    {
        q: "How do upstream systems work?",
        a: "Upstream systems (like GSCM or ASAP) represent the parent data platforms that feed your sources. Linking sources to upstream systems enables schedule discrepancy detection. PostgreSQL materialized view dependencies are detected automatically via pg_depend."
    },
    {
        q: "What does the Schedule Discrepancies check do?",
        a: "It validates that data flows in the right order: Upstream System refreshes before Source, which refreshes before Report. If the timing is wrong (e.g., a report refreshes before its source), it flags a warning or critical issue. pg_cron schedules are also scanned for mismatches."
    },
    {
        q: "What is the Archive feature?",
        a: "Reports, sources, and upstream systems can be archived to remove them from active views without deleting data. Archived items are hidden by default but can be shown with the Show Archived toggle."
    },
    {
        q: "Can I add sources and reports manually?",
        a: "Yes. Under Tools, Create Artifacts lets you add reports, sources or upstream systems manually. Users manages BI and Business team members, their emails and optional SQL usernames."
    },
    {
        q: "What is the Full Export?",
        a: "Under Tools, Full Export generates a structured text dump of all platform data (sources, reports, flows, lineage) with section checkboxes. Includes a diagnostic report."
    },
    {
        q: "How do GSCM flows work?",
        a: "GSCM is a separate portal from ASAP. You configure a report inside GSCM and save it as a bookmark on its home screen; Flows > Catalog > GSCM > Scan bookmarks then catalogues every bookmark you saved. A GSCM flow points at one bookmark and has no filters or period to set here - the bookmark already holds them. Each run opens the bookmark, exports GSCM's Excel workbook, normalizes it to CSV, and hands it to SQL like any other flow."
    },
    {
        q: "What is the AI Assistant?",
        a: "The bottom-right Operations Investigator explains one selected Flow or Pipeline run using bounded read-only evidence. It can recommend a next step, but it cannot retry, resume, refresh, edit, or send anything."
    },
    {
        q: "What database does the platform use?",
        a: "A single SQLite file (governance.db). No external database server needed. A daily backup runs automatically at 6 AM. This file is the only thing you need to back up to preserve all state."
    },
    {
        q: "How do I set up the platform?",
        a: "Run setup.ps1 as Administrator. It installs portable Python, dependencies, and registers the app as a Windows service. The app starts automatically and is accessible at http://localhost:8000. Multiple users on the network can connect via the machine's IP address."
    },
];

async function renderFaq() {
    const items = FAQ_ITEMS.map((f, i) => `
        <div class="faq-item">
            <div class="faq-question" data-faq-idx="${i}" role="button" tabindex="0" aria-expanded="false" aria-controls="faq-ans-${i}">
                <span class="faq-chevron">&#9654;</span>
                <span>${f.q}</span>
            </div>
            <div class="faq-answer" id="faq-ans-${i}" role="region">${f.a}</div>
        </div>
    `).join("");

    return `
        <div class="page-header">
            <h1>FAQ</h1>
            <span class="subtitle">${FAQ_ITEMS.length} questions</span>
        </div>
        <div class="faq-list">
            ${items}
        </div>
    `;
}

function bindFaqPage() {
    document.querySelectorAll(".faq-question[data-faq-idx]").forEach(q => {
        const toggle = () => {
            const idx = q.dataset.faqIdx;
            const ans = document.getElementById("faq-ans-" + idx);
            if (!ans) return;
            const open = q.classList.contains("expanded");
            if (open) {
                q.classList.remove("expanded");
                ans.classList.remove("visible");
                q.setAttribute("aria-expanded", "false");
            } else {
                q.classList.add("expanded");
                ans.classList.add("visible");
                q.setAttribute("aria-expanded", "true");
            }
        };
        q.addEventListener("click", toggle);
        q.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); }
        });
    });
}

async function renderPremiumViewers() {
    const data = await api("/api/usage/premium-viewers");
    const viewers = data.viewers || [];
    const emails = viewers.map(v => v.email).join("\n");
    return `
        <div class="page-header">
            <h1>Premium Viewers</h1>
            <span class="subtitle">${viewers.length} premium viewer${viewers.length === 1 ? "" : "s"} - ${data.weight || 5}x impact weight</span>
            <button class="btn-outline" id="btn-premium-sync-usage" style="font-size:0.78rem">Sync Usage</button>
        </div>
        <div class="settings-panel" style="max-width:760px">
            <label for="premium-viewers-input" style="display:block;font-size:0.78rem;font-weight:600;color:var(--text-dim);margin-bottom:0.35rem">Viewer emails</label>
            <textarea id="premium-viewers-input" rows="12" spellcheck="false" style="width:100%;font-family:monospace;font-size:0.82rem;background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:6px;padding:0.75rem">${esc(emails)}</textarea>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:0.75rem;margin-top:0.75rem;flex-wrap:wrap">
                <span style="color:var(--text-dim);font-size:0.78rem">One email per line. Commas and semicolons also work.</span>
                <button id="btn-save-premium-viewers">Save Premium Viewers</button>
            </div>
        </div>
    `;
}

function bindPremiumViewersPage() {
    const saveBtn = document.getElementById("btn-save-premium-viewers");
    const input = document.getElementById("premium-viewers-input");
    if (saveBtn && input) {
        saveBtn.addEventListener("click", async () => {
            const emails = input.value.split(/[\n,;]+/).map(v => v.trim()).filter(Boolean);
            saveBtn.disabled = true;
            saveBtn.textContent = "Saving...";
            try {
                const result = await apiPut("/api/usage/premium-viewers", { emails });
                toast(`Saved ${result.count} premium viewer${result.count === 1 ? "" : "s"}`);
                await navigate("premiumviewers");
            } catch (err) {
                toast("Save failed: " + err.message);
                saveBtn.disabled = false;
                saveBtn.textContent = "Save Premium Viewers";
            }
        });
    }

    const syncBtn = document.getElementById("btn-premium-sync-usage");
    if (syncBtn) {
        syncBtn.addEventListener("click", async () => {
            syncBtn.disabled = true;
            syncBtn.textContent = "Syncing...";
            try {
                const result = await apiPost("/api/usage/sync");
                toast(result.message || "Usage sync complete");
                await navigate("premiumviewers");
            } catch (err) {
                toast("Usage sync failed: " + err.message);
                syncBtn.disabled = false;
                syncBtn.textContent = "Sync Usage";
            }
        });
    }
}

// ── Settings > AI ──

const _AI_MODE_LABELS = {
    disabled: "Disabled",
    preview: "Preview",
    qwen: "Local AI",
};

let _aiModelDiscoveryGeneration = 0;
const _AI_CUSTOM_MODEL_VALUE = "__metronome_custom_model__";

function _aiSettingsEffectiveLabel(settings) {
    const state = settings?.effective_state;
    if (typeof state === "string" && state.trim()) {
        const labels = {
            disabled: "No new AI work will run",
            deterministic_preview: "Deterministic preview; no model is called",
            configured: "Local AI is configured for enabled features",
        };
        return labels[state.trim()] || state.trim().replaceAll("_", " ");
    }
    if (state && typeof state === "object") {
        for (const key of ["label", "status", "reason", "mode"]) {
            if (typeof state[key] === "string" && state[key].trim()) return state[key].trim();
        }
    }
    if (settings?.mode === "qwen") return "Local AI is selected for enabled features";
    if (settings?.mode === "preview") return "Deterministic preview only";
    return "No new AI work will run";
}

function _aiSettingsModeBadge(mode) {
    if (mode === "qwen") return "badge-green";
    if (mode === "preview") return "badge-yellow";
    return "badge-muted";
}

function _aiSettingsOption(value, current, label) {
    return `<option value="${esc(value)}" ${value === current ? "selected" : ""}>${esc(label)}</option>`;
}

function _aiSettingsModelIds(payload) {
    const raw = Array.isArray(payload)
        ? payload
        : Array.isArray(payload?.models)
            ? payload.models
            : Array.isArray(payload?.data)
                ? payload.data
                : [];
    const seen = new Set();
    const models = [];
    raw.forEach(item => {
        const id = String(
            typeof item === "string" ? item : item?.id ?? item?.model ?? item?.name ?? ""
        ).trim();
        if (!id || seen.has(id)) return;
        seen.add(id);
        models.push(id);
    });
    return models;
}

function _aiSettingsModelOptions(models, current, { catalogLoaded = false, customSelected = false } = {}) {
    const selected = String(current || "").trim();
    const available = _aiSettingsModelIds(models);
    const options = [];
    if (selected && !customSelected && !available.includes(selected)) {
        const suffix = catalogLoaded ? "current; not advertised" : "current selection";
        options.push(`<option value="${esc(selected)}" selected>${esc(selected)} (${suffix})</option>`);
    }
    available.forEach(model => {
        options.push(`<option value="${esc(model)}" ${!customSelected && model === selected ? "selected" : ""}>${esc(model)}</option>`);
    });
    if (!options.length) {
        options.push('<option value="" selected disabled>Choose or load a model</option>');
    }
    options.push(`<option value="${_AI_CUSTOM_MODEL_VALUE}" ${customSelected ? "selected" : ""}>Custom model ID…</option>`);
    return options.join("");
}

function _aiSettingsSelectedModel() {
    const select = document.getElementById("ai-model");
    if (select?.value === _AI_CUSTOM_MODEL_VALUE) {
        return document.getElementById("ai-model-custom")?.value.trim() || "";
    }
    return select?.value.trim() || "";
}

function _aiSettingsModelsPayload() {
    const payload = {
        endpoint: document.getElementById("ai-endpoint")?.value.trim() || "",
        clear_api_key: Boolean(document.getElementById("ai-clear-api-key")?.checked),
    };
    const apiKey = document.getElementById("ai-api-key")?.value || "";
    if (apiKey && !payload.clear_api_key) payload.api_key = apiKey;
    return payload;
}

function _syncAISettingsCustomModel() {
    const select = document.getElementById("ai-model");
    const custom = document.getElementById("ai-model-custom");
    if (!select || !custom) return;
    const visible = select.value === _AI_CUSTOM_MODEL_VALUE;
    custom.hidden = !visible;
    custom.disabled = !visible || select.disabled;
}

function _invalidateAISettingsModels() {
    ++_aiModelDiscoveryGeneration;
    const select = document.getElementById("ai-model");
    const button = document.getElementById("btn-refresh-ai-models");
    const status = document.getElementById("ai-models-status");
    if (!select || !button || !status) return;
    const customSelected = select.value === _AI_CUSTOM_MODEL_VALUE;
    const current = _aiSettingsSelectedModel();
    select.innerHTML = _aiSettingsModelOptions(
        [],
        current,
        { customSelected },
    );
    select.disabled = false;
    button.disabled = false;
    button.textContent = "Refresh models";
    status.dataset.status = "warning";
    status.textContent = "Connection details changed. Refresh models to verify the available list.";
    _syncAISettingsCustomModel();
}

async function _loadAISettingsModels({ quiet = false } = {}) {
    // Invalidate any older lookup before every early return. Clearing the
    // endpoint while a request is in flight must not let stale models win.
    const generation = ++_aiModelDiscoveryGeneration;
    const select = document.getElementById("ai-model");
    const custom = document.getElementById("ai-model-custom");
    const button = document.getElementById("btn-refresh-ai-models");
    const status = document.getElementById("ai-models-status");
    const endpoint = document.getElementById("ai-endpoint")?.value.trim() || "";
    if (!select || !button || !status) return;
    if (!endpoint) {
        select.disabled = false;
        button.disabled = false;
        button.textContent = "Refresh models";
        _syncAISettingsCustomModel();
        status.dataset.status = "failed";
        status.textContent = "Enter the provider endpoint, then load its models.";
        return;
    }

    const customSelected = select.value === _AI_CUSTOM_MODEL_VALUE;
    const current = _aiSettingsSelectedModel();
    select.disabled = true;
    if (custom) custom.disabled = true;
    button.disabled = true;
    button.textContent = "Loading...";
    status.dataset.status = "working";
    status.textContent = "Reading the provider's /models list...";
    try {
        const result = await apiPostJson("/api/ai/settings/models", _aiSettingsModelsPayload());
        if (generation !== _aiModelDiscoveryGeneration || !select.isConnected) return;
        const models = _aiSettingsModelIds(result);
        select.innerHTML = _aiSettingsModelOptions(
            models,
            current,
            { catalogLoaded: true, customSelected },
        );
        _syncAISettingsCustomModel();
        if (models.length) {
            const unavailable = current && !customSelected && !models.includes(current);
            status.dataset.status = unavailable ? "warning" : "passed";
            status.textContent = unavailable
                ? `${models.length} model${models.length === 1 ? "" : "s"} available; the current selection is not advertised. Choose a listed model or use Custom model ID.`
                : `${models.length} model${models.length === 1 ? "" : "s"} available from /models.`;
        } else {
            status.dataset.status = "failed";
            status.textContent = "The provider returned no models. The currently saved model is still available.";
        }
    } catch (err) {
        if (generation !== _aiModelDiscoveryGeneration || !select.isConnected) return;
        status.dataset.status = "failed";
        status.textContent = `Could not load /models: ${err.message}`;
        if (!quiet) toast("Model list was not loaded: " + err.message);
    } finally {
        if (generation === _aiModelDiscoveryGeneration && button.isConnected) {
            select.disabled = false;
            button.disabled = false;
            button.textContent = "Refresh models";
            _syncAISettingsCustomModel();
        }
    }
}

function _aiSettingsNumber(id, fallback) {
    const value = Number(document.getElementById(id)?.value);
    return Number.isFinite(value) ? value : fallback;
}

function _aiSettingsPayload() {
    const mode = document.querySelector('input[name="ai-mode"]:checked')?.value || "disabled";
    const payload = {
        mode,
        endpoint: document.getElementById("ai-endpoint")?.value.trim() || "",
        model: _aiSettingsSelectedModel(),
        provider_profile: document.getElementById("ai-provider-profile")?.value || "auto",
        reasoning_effort: document.getElementById("ai-reasoning-effort")?.value || "medium",
        max_tool_calls: _aiSettingsNumber("ai-max-tool-calls", 8),
        max_model_turns: _aiSettingsNumber("ai-max-model-turns", 6),
        max_seconds: _aiSettingsNumber("ai-max-seconds", 180),
        http_timeout_seconds: _aiSettingsNumber("ai-http-timeout-seconds", 90),
        max_output_tokens: _aiSettingsNumber("ai-max-output-tokens", 4096),
        temperature: _aiSettingsNumber("ai-temperature", 1),
        top_p: _aiSettingsNumber("ai-top-p", 0.95),
        operations_investigator_enabled: Boolean(document.getElementById("ai-feature-operations")?.checked),
        automatic_alert_review_enabled: Boolean(document.getElementById("ai-feature-alert-review")?.checked),
        alert_email_analysis_enabled: Boolean(document.getElementById("ai-feature-alert-email")?.checked),
        documentation_suggestions_enabled: Boolean(document.getElementById("ai-feature-documentation")?.checked),
        pipeline_explanations_enabled: Boolean(document.getElementById("ai-feature-pipeline-explanations")?.checked),
        clear_api_key: Boolean(document.getElementById("ai-clear-api-key")?.checked),
    };
    const apiKey = document.getElementById("ai-api-key")?.value || "";
    if (apiKey && !payload.clear_api_key) payload.api_key = apiKey;
    return payload;
}

function _syncAISettingsMode() {
    const mode = document.querySelector('input[name="ai-mode"]:checked')?.value || "disabled";
    const connectionReady = Boolean(
        document.getElementById("ai-endpoint")?.value.trim()
        && _aiSettingsSelectedModel()
    );
    document.querySelectorAll(".ai-mode-card").forEach(card => {
        card.classList.toggle("selected", card.querySelector("input")?.checked === true);
    });
    const testButton = document.getElementById("btn-test-ai-settings");
    if (testButton) {
        testButton.disabled = mode !== "qwen" || !connectionReady;
        testButton.title = mode !== "qwen"
            ? "Select Local AI mode to test the model connection"
            : connectionReady
                ? "Send an empty-context connection check"
                : "Enter an endpoint and choose a model first";
    }
    const note = document.getElementById("ai-mode-note");
    if (note) {
        note.textContent = mode === "qwen"
            ? "Enabled features use the configured local AI provider."
            : mode === "preview"
                ? "Enabled features show deterministic platform facts without calling a model."
                : "No new AI analyses run. Your connection and feature choices remain saved.";
    }
}

async function renderAISettings() {
    const settings = await api("/api/ai/settings");
    window._aiSettings = settings;
    const mode = settings.mode || "disabled";
    const features = [
        settings.operations_investigator_enabled,
        settings.automatic_alert_review_enabled,
        settings.alert_email_analysis_enabled,
        settings.documentation_suggestions_enabled,
        settings.pipeline_explanations_enabled,
    ];
    const enabledCount = features.filter(Boolean).length;
    const source = settings.configuration_source || "defaults";
    const keySource = settings.api_key_configured
        ? (settings.api_key_source ? `configured via ${settings.api_key_source}` : "configured")
        : "not configured";
    const checked = value => value ? "checked" : "";

    return `
        <div class="page-header ai-settings-header">
            <div>
                <h1>AI</h1>
                <span class="subtitle">One place to control every model-backed feature in Metronome</span>
            </div>
            <span class="badge ${_aiSettingsModeBadge(mode)}">${esc(_AI_MODE_LABELS[mode] || mode)}</span>
        </div>

        <div class="ai-settings-shell">
            <section class="settings-panel ai-settings-status" aria-labelledby="ai-status-heading">
                <div class="section-header">
                    <div><h2 id="ai-status-heading">Current status</h2><p>${esc(_aiSettingsEffectiveLabel(settings))}</p></div>
                </div>
                <div class="ai-status-grid">
                    <div><span>Mode</span><strong>${esc(_AI_MODE_LABELS[mode] || mode)}</strong></div>
                    <div><span>Model</span><strong>${esc(settings.model || "Not set")}</strong></div>
                    <div><span>API key</span><strong>${esc(keySource)}</strong></div>
                    <div><span>Features</span><strong>${enabledCount} of 5 enabled</strong></div>
                </div>
                <p class="ai-settings-source">Configuration source: ${esc(source)}. New work uses the latest saved settings; an analysis already running keeps the settings snapshot it started with.</p>
            </section>

            <form id="ai-settings-form" class="ai-settings-form" autocomplete="off">
                <section class="settings-panel" aria-labelledby="ai-mode-heading">
                    <div class="section-header">
                        <div><h2 id="ai-mode-heading">Operating mode</h2><p>This master control applies before every feature-specific switch.</p></div>
                    </div>
                    <div class="ai-mode-grid">
                        <label class="ai-mode-card ${mode === "disabled" ? "selected" : ""}">
                            <input type="radio" name="ai-mode" value="disabled" ${mode === "disabled" ? "checked" : ""}>
                            <span><strong>Disabled</strong><small>Do not start new AI work.</small></span>
                        </label>
                        <label class="ai-mode-card ${mode === "preview" ? "selected" : ""}">
                            <input type="radio" name="ai-mode" value="preview" ${mode === "preview" ? "checked" : ""}>
                            <span><strong>Preview</strong><small>Use deterministic facts; do not call a model.</small></span>
                        </label>
                        <label class="ai-mode-card ${mode === "qwen" ? "selected" : ""}">
                            <input type="radio" name="ai-mode" value="qwen" ${mode === "qwen" ? "checked" : ""}>
                            <span><strong>Local AI</strong><small>Use the configured local model provider.</small></span>
                        </label>
                    </div>
                    <p class="ai-mode-note" id="ai-mode-note"></p>
                </section>

                <section class="settings-panel" aria-labelledby="ai-connection-heading">
                    <div class="section-header">
                        <div><h2 id="ai-connection-heading">AI provider</h2><p>OpenAI-compatible endpoint used by every model-backed function.</p></div>
                    </div>
                    <div class="ai-settings-grid">
                        <label class="ai-setting-field ai-setting-wide">
                            <span>Endpoint</span>
                            <input id="ai-endpoint" type="url" value="${esc(settings.endpoint || "")}" placeholder="http://localhost:11434/v1/chat/completions" spellcheck="false">
                            <small>Use the complete chat-completions URL. Metronome derives and reads the provider's /models endpoint without sending platform data.</small>
                        </label>
                        <div class="ai-setting-field">
                            <span id="ai-model-label">Model</span>
                            <div class="ai-model-picker">
                                <select id="ai-model" aria-labelledby="ai-model-label">${_aiSettingsModelOptions([], settings.model)}</select>
                                <button type="button" class="btn-outline" id="btn-refresh-ai-models">Refresh models</button>
                            </div>
                            <input id="ai-model-custom" class="ai-model-custom" value="" placeholder="Enter the exact model ID" spellcheck="false" hidden disabled>
                            <small id="ai-models-status" class="ai-test-result" role="status" aria-live="polite">Available models load automatically from /models.</small>
                        </div>
                        <label class="ai-setting-field">
                            <span>Provider profile</span>
                            <select id="ai-provider-profile">
                                ${_aiSettingsOption("auto", settings.provider_profile, "Auto-detect")}
                                ${_aiSettingsOption("qwen_vllm", settings.provider_profile, "Qwen on vLLM")}
                                ${_aiSettingsOption("openai_compatible", settings.provider_profile, "OpenAI-compatible")}
                            </select>
                        </label>
                        <label class="ai-setting-field ai-setting-wide">
                            <span>API key</span>
                            <input id="ai-api-key" type="password" value="" placeholder="${settings.api_key_configured ? "Saved key is configured — leave blank to keep it" : "Optional for endpoints that do not require a key"}" autocomplete="new-password" spellcheck="false">
                            <small>The saved key is never returned. Blank keeps it only for the same endpoint host; changing host never forwards the old key, so enter a new one only if required.</small>
                        </label>
                        <label class="ai-clear-key">
                            <input id="ai-clear-api-key" type="checkbox">
                            <span>Explicitly remove the saved API key</span>
                        </label>
                    </div>
                    <div class="ai-connection-actions">
                        <button type="button" class="btn-outline" id="btn-test-ai-settings">Test model connection</button>
                        <span id="ai-test-result" class="ai-test-result" role="status" aria-live="polite">The test sends no report, Flow, Pipeline, or Alert data.</span>
                    </div>
                </section>

                <section class="settings-panel" aria-labelledby="ai-features-heading">
                    <div class="section-header">
                        <div><h2 id="ai-features-heading">Features</h2><p>Choose exactly where Metronome may use the selected operating mode.</p></div>
                    </div>
                    <div class="ai-feature-list">
                        <label class="ai-feature-row">
                            <input id="ai-feature-operations" type="checkbox" ${checked(settings.operations_investigator_enabled)}>
                            <span><strong>Operations Investigator</strong><small>Analyze one selected Flow, Pipeline run, or Alert using bounded read-only evidence.</small></span>
                        </label>
                        <label class="ai-feature-row">
                            <input id="ai-feature-alert-review" type="checkbox" ${checked(settings.automatic_alert_review_enabled)}>
                            <span><strong>Automatic Alert review</strong><small>Check each current Alert, assess whether the evidence supports it, and suggest a next step.</small></span>
                        </label>
                        <label class="ai-feature-row">
                            <input id="ai-feature-alert-email" type="checkbox" ${checked(settings.alert_email_analysis_enabled)}>
                            <span><strong>Alert email analysis</strong><small>Include the current concise Alert assessment and suggestion in Outlook summaries.</small></span>
                        </label>
                        <label class="ai-feature-row">
                            <input id="ai-feature-documentation" type="checkbox" ${checked(settings.documentation_suggestions_enabled)}>
                            <span><strong>Documentation suggestions</strong><small>Let the local model propose missing documentation; preview placeholders are never saved as suggestions.</small></span>
                        </label>
                        <label class="ai-feature-row">
                            <input id="ai-feature-pipeline-explanations" type="checkbox" ${checked(settings.pipeline_explanations_enabled)}>
                            <span><strong>Pipeline connection explanations</strong><small>Explain the business purpose and exact joins, columns, filters, and transformations behind PostgreSQL dependency and semantic-model edges. Answers that skip an evidenced join, filter, or column are rejected and retried once; the fallback text is derived from the SQL definition itself.</small></span>
                        </label>
                    </div>
                </section>

                <details class="settings-panel ai-advanced-settings">
                    <summary>Advanced model limits</summary>
                    <p>Bound how much time and work one model request may consume.</p>
                    <div class="ai-settings-grid">
                        <label class="ai-setting-field"><span>Reasoning effort</span><select id="ai-reasoning-effort">
                            ${_aiSettingsOption("low", settings.reasoning_effort, "Low")}
                            ${_aiSettingsOption("medium", settings.reasoning_effort, "Medium")}
                            ${_aiSettingsOption("xhigh", settings.reasoning_effort, "Extra high")}
                        </select></label>
                        <label class="ai-setting-field"><span>Tool calls</span><input id="ai-max-tool-calls" type="number" min="1" max="12" value="${esc(settings.max_tool_calls ?? 8)}"></label>
                        <label class="ai-setting-field"><span>Model turns</span><input id="ai-max-model-turns" type="number" min="1" max="8" value="${esc(settings.max_model_turns ?? 6)}"></label>
                        <label class="ai-setting-field"><span>Total seconds</span><input id="ai-max-seconds" type="number" min="30" max="300" value="${esc(settings.max_seconds ?? 180)}"></label>
                        <label class="ai-setting-field"><span>HTTP timeout seconds</span><input id="ai-http-timeout-seconds" type="number" min="10" max="180" step="0.5" value="${esc(settings.http_timeout_seconds ?? 90)}"></label>
                        <label class="ai-setting-field"><span>Maximum output tokens</span><input id="ai-max-output-tokens" type="number" min="512" max="8192" step="128" value="${esc(settings.max_output_tokens ?? 4096)}"></label>
                        <label class="ai-setting-field"><span>Temperature</span><input id="ai-temperature" type="number" min="0" max="1.5" step="0.05" value="${esc(settings.temperature ?? 1)}"></label>
                        <label class="ai-setting-field"><span>Top P</span><input id="ai-top-p" type="number" min="0.1" max="1" step="0.05" value="${esc(settings.top_p ?? 0.95)}"></label>
                    </div>
                </details>

                <aside class="ai-readonly-note">
                    <strong>Read-only by design.</strong> The model can receive the platform evidence needed for the selected feature and can return an assessment. It cannot edit data, retry runs, refresh reports, or send email. Endpoint and API-key values are connection settings and are never added to model prompt context.
                </aside>

                <div class="ai-save-bar">
                    <span>Changes affect new AI work immediately after saving.</span>
                    <button type="submit" id="btn-save-ai-settings">Save AI settings</button>
                </div>
            </form>
        </div>
    `;
}

function bindAISettingsPage() {
    const form = document.getElementById("ai-settings-form");
    const apiKey = document.getElementById("ai-api-key");
    const clearKey = document.getElementById("ai-clear-api-key");
    const endpoint = document.getElementById("ai-endpoint");
    const model = document.getElementById("ai-model");
    const customModel = document.getElementById("ai-model-custom");
    const refreshModels = document.getElementById("btn-refresh-ai-models");
    const testButton = document.getElementById("btn-test-ai-settings");
    const testResult = document.getElementById("ai-test-result");

    document.querySelectorAll('input[name="ai-mode"]').forEach(input => input.addEventListener("change", _syncAISettingsMode));
    _syncAISettingsMode();
    _syncAISettingsCustomModel();

    refreshModels?.addEventListener("click", () => _loadAISettingsModels());
    endpoint?.addEventListener("input", () => {
        _syncAISettingsMode();
        _invalidateAISettingsModels();
    });
    endpoint?.addEventListener("change", () => {
        _syncAISettingsMode();
        _loadAISettingsModels();
    });
    model?.addEventListener("change", () => {
        _syncAISettingsCustomModel();
        _syncAISettingsMode();
        if (model.value === _AI_CUSTOM_MODEL_VALUE) customModel?.focus();
    });
    customModel?.addEventListener("input", _syncAISettingsMode);
    apiKey?.addEventListener("input", _invalidateAISettingsModels);
    _loadAISettingsModels({ quiet: true });

    clearKey?.addEventListener("change", () => {
        if (!apiKey) return;
        if (clearKey.checked) apiKey.value = "";
        apiKey.disabled = clearKey.checked;
        _invalidateAISettingsModels();
    });

    testButton?.addEventListener("click", async () => {
        testButton.disabled = true;
        testButton.textContent = "Testing...";
        if (testResult) {
            testResult.dataset.status = "working";
            testResult.textContent = "Contacting the configured model without business context...";
        }
        try {
            const result = await apiPostJson("/api/ai/settings/test", _aiSettingsPayload());
            const failed = result.ok === false || result.success === false || ["error", "failed"].includes(String(result.status || "").toLowerCase());
            const latency = Number.isFinite(Number(result.latency_ms)) ? ` (${Math.round(Number(result.latency_ms))} ms)` : "";
            const message = result.message || result.detail || (failed ? "Connection failed" : "Connection succeeded");
            if (testResult) {
                testResult.dataset.status = failed ? "failed" : "passed";
                testResult.textContent = `${message}${latency}`;
            }
        } catch (err) {
            if (testResult) {
                testResult.dataset.status = "failed";
                testResult.textContent = "Connection test failed: " + err.message;
            }
        } finally {
            testButton.textContent = "Test model connection";
            _syncAISettingsMode();
        }
    });

    form?.addEventListener("submit", async event => {
        event.preventDefault();
        const saveButton = document.getElementById("btn-save-ai-settings");
        saveButton.disabled = true;
        saveButton.textContent = "Saving...";
        try {
            const updated = await apiPut("/api/ai/settings", _aiSettingsPayload());
            window._aiSettings = updated;
            toast("AI settings saved for new work");
            await navigate("ai");
        } catch (err) {
            toast("AI settings were not saved: " + err.message);
            saveButton.disabled = false;
            saveButton.textContent = "Save AI settings";
        }
    });
}

// ── System > Updates ──

const _UPDATE_ACTIVE_STATES = new Set([
    "reserved", "queued", "pending", "launching", "launched", "running",
    "updating", "restarting", "verifying",
]);

function _updatesRecord(value) {
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function _updatesHumanize(value) {
    return String(value || "unknown")
        .replaceAll("_", " ")
        .replace(/\b\w/g, char => char.toUpperCase());
}

function _updatesShortCommit(value) {
    const commit = String(value || "").trim();
    return commit ? commit.slice(0, 9) : "Not available";
}

function _updatesAttemptStatus(attempt) {
    return String(_updatesRecord(attempt).status || _updatesRecord(attempt).state || "").toLowerCase();
}

function _updatesAttemptActive(attempt) {
    return _UPDATE_ACTIVE_STATES.has(_updatesAttemptStatus(attempt));
}

function _updatesAttemptId(attempt) {
    const data = _updatesRecord(attempt);
    return data.attempt_id || data.id || null;
}

function _updatesAttemptTarget(attempt) {
    const data = _updatesRecord(attempt);
    return String(data.target_commit || data.commit || "").trim();
}

function _updatesReadiness(value, fallbackReason = null) {
    if (typeof value === "boolean") {
        return { ready: value, reason: value ? null : (fallbackReason || "The unattended updater task is not ready.") };
    }
    const data = _updatesRecord(value);
    const status = String(data.status || "").toLowerCase();
    const ready = Boolean(data.ready ?? data.configured ?? data.available ?? (status === "ready"));
    const reasons = Array.isArray(data.reasons) ? data.reasons.filter(Boolean).join(" ") : null;
    return {
        ready,
        reason: data.reason || data.message || reasons || (ready ? null : (fallbackReason || "The unattended updater task is not ready.")),
    };
}

function _updatesBlockers(value) {
    if (!value) return [];
    if (typeof value === "string") return value.trim() ? [value.trim()] : [];
    if (Array.isArray(value)) {
        return value.flatMap(item => {
            if (typeof item === "string") return item.trim() ? [item.trim()] : [];
            const data = _updatesRecord(item);
            const label = data.label || data.name || data.job_type || data.type;
            const count = Number(data.count ?? data.active ?? 0);
            if (label && Number.isFinite(count) && count > 0) return [`${label}: ${count}`];
            return data.message ? [String(data.message)] : [];
        });
    }
    const data = _updatesRecord(value);
    if (Array.isArray(data.blockers)) return _updatesBlockers(data.blockers);
    if (data.idle === true || data.has_active_work === false || data.busy === false) return [];
    const ignored = new Set(["idle", "busy", "has_active_work", "total", "blockers", "checked_at"]);
    const blockers = [];
    for (const [key, raw] of Object.entries(data)) {
        if (ignored.has(key) || raw === null || raw === undefined || raw === false || raw === 0 || raw === "") continue;
        const label = _updatesHumanize(key);
        if (typeof raw === "number") blockers.push(`${label}: ${raw}`);
        else if (raw === true) blockers.push(label);
        else if (Array.isArray(raw) && raw.length) blockers.push(`${label}: ${raw.length}`);
        else if (typeof raw === "string") blockers.push(raw);
        else if (typeof raw === "object" && Number(raw.count || 0) > 0) blockers.push(`${label}: ${raw.count}`);
    }
    return [...new Set(blockers)];
}

function _normalizeUpdateStatus(rawValue) {
    const raw = _updatesRecord(rawValue);
    const auto = _updatesRecord(raw.auto_update);
    const testsRaw = _updatesRecord(raw.tests_gate);
    const testsState = String(testsRaw.state || "not_checked").toLowerCase();
    const activeCandidate = Object.keys(_updatesRecord(raw.active_attempt)).length
        ? raw.active_attempt
        : raw.attempt;
    const activeAttempt = _updatesAttemptActive(activeCandidate) ? activeCandidate : null;
    const latestAttempt = Object.keys(_updatesRecord(raw.latest_attempt)).length ? raw.latest_attempt : null;
    const currentCommit = String(raw.current_commit || auto.deployed_commit || "").trim();
    const latestCommit = String(raw.latest_commit || auto.latest_commit || "").trim();
    const upToDate = typeof raw.up_to_date === "boolean" ? raw.up_to_date : null;
    const updateAvailable = Boolean(auto.update_available ?? (upToDate === false));
    const status = String(auto.status || raw.status || (
        _updatesAttemptActive(activeAttempt) ? _updatesAttemptStatus(activeAttempt)
            : updateAvailable ? "update_available"
                : upToDate === true ? "up_to_date" : "unknown"
    )).toLowerCase();
    return {
        raw,
        auto,
        enabled: Boolean(auto.enabled),
        branch: auto.branch || "main",
        intervalSeconds: Number(auto.interval_seconds || Number(auto.interval_minutes || 1.5) * 60),
        taskName: auto.task_name || "Metronome update task",
        version: raw.version || "Unknown",
        currentCommit,
        latestCommit,
        upToDate,
        updateAvailable,
        checkError: raw.update_check_error || auto.check_error || null,
        status,
        lastCheckedAt: auto.last_checked_at || null,
        lastAttemptAt: auto.last_attempt_at || null,
        lastAttemptCommit: auto.last_attempt_commit || null,
        lastError: auto.last_error || null,
        testsGate: {
            state: testsState,
            workflow: testsRaw.workflow || "Tests",
            targetCommit: String(testsRaw.target_commit || latestCommit || "").trim(),
            status: testsRaw.status || null,
            conclusion: testsRaw.conclusion || null,
            checkedAt: testsRaw.checked_at || null,
            message: testsRaw.message || "The Tests workflow has not been checked yet.",
            error: testsRaw.error || null,
            url: testsRaw.url || null,
        },
        readiness: _updatesReadiness(raw.updater_ready, raw.updater_error),
        blockers: _updatesBlockers(raw.active_work),
        activeAttempt,
        latestAttempt,
        canApply: Boolean(raw.can_apply),
    };
}

function _updatesStatusBadge(status) {
    if (["up_to_date", "succeeded", "completed", "ready"].includes(status)) return "badge-green";
    if (["failed", "error", "blocked", "tests_failed", "tests_check_failed"].includes(status)) return "badge-red";
    if (_UPDATE_ACTIVE_STATES.has(status)) return "badge-blue";
    if (["update_available", "deferred", "check_failed", "waiting_for_tests", "main_changed_during_tests_check"].includes(status)) return "badge-yellow";
    return "badge-muted";
}

function _updatesWhen(value) {
    if (!value) return "Never";
    return `<span title="${esc(formatDate(value))}">${esc(timeAgo(value))}</span>`;
}

function _updatesAttemptHtml(attemptValue, fallback = {}) {
    const attempt = _updatesRecord(attemptValue);
    const status = String(attempt.status || attempt.state || fallback.status || "none").toLowerCase();
    const target = attempt.target_commit || attempt.commit || fallback.commit;
    const when = attempt.finished_at || attempt.started_at || attempt.launched_at || attempt.created_at || fallback.when;
    const trigger = attempt.trigger_source || attempt.trigger || fallback.trigger;
    const message = attempt.message || attempt.stage || fallback.message;
    const error = attempt.error_message || attempt.error || fallback.error;
    if (!Object.keys(attempt).length && !target && !when && !error) {
        return '<div class="updates-empty">No update attempt has been recorded yet.</div>';
    }
    return `
        <div class="updates-attempt-head">
            <span class="badge ${_updatesStatusBadge(status)}">${esc(_updatesHumanize(status))}</span>
            ${target ? `<code title="${esc(target)}">${esc(_updatesShortCommit(target))}</code>` : ""}
            ${when ? `<span>${_updatesWhen(when)}</span>` : ""}
        </div>
        ${trigger ? `<p>Triggered by <strong>${esc(_updatesHumanize(trigger))}</strong>.</p>` : ""}
        ${message ? `<p>${esc(message)}</p>` : ""}
        ${error ? `<div class="updates-error"><strong>Last error:</strong> ${esc(error)}</div>` : ""}
    `;
}

function _updatesSettingsPayload() {
    return { enabled: Boolean(document.getElementById("updates-auto-enabled")?.checked) };
}

async function renderUpdates() {
    const [raw, remoteControl] = await Promise.all([
        api("/api/system/updates"),
        api("/api/system/remote-flow-control").catch(() => null),
    ]);
    const status = _normalizeUpdateStatus(raw);
    window._updatesStatus = status;
    window._remoteFlowControlStatus = remoteControl;
    const active = _updatesAttemptActive(status.activeAttempt);
    const installDisabled = !status.readiness.ready || !status.currentCommit || active;
    const installReason = active ? "An update is in progress. Reconnecting after restart."
        : !status.readiness.ready ? status.readiness.reason
        : !status.currentCommit ? "Run setup.ps1 once to prepare this installation."
        : "Fetches the latest version and runs setup. Metronome will restart, interrupting active work.";
    const lastAttempt = status.activeAttempt || status.latestAttempt;
    const latestLabel = status.latestCommit ? _updatesShortCommit(status.latestCommit) : "Unknown";
    const releaseStatus = active ? "updating" : status.checkError ? "check_failed"
        : status.upToDate === true ? "up_to_date" : status.updateAvailable ? "update_available" : status.status;
    const overallLabel = _updatesHumanize(releaseStatus);
    const fallbackAttempt = status.lastAttemptAt || status.lastAttemptCommit
        ? {
            status: status.lastError ? "failed" : "none",
            commit: status.lastAttemptCommit,
            when: status.lastAttemptAt,
            error: status.lastError,
        }
        : {};

    return `
        <div class="page-header updates-header">
            <h1>Updates</h1>
            <span class="badge ${_updatesStatusBadge(releaseStatus)}">${esc(overallLabel)}</span>
        </div>
        <div class="updates-shell">
            <section class="settings-panel updates-overview">
                <div class="updates-action-row">
                    <div class="updates-version-summary">
                        <strong>Installed ${esc(_updatesShortCommit(status.currentCommit))}</strong>
                        <small>Latest ${esc(latestLabel)} · Checked ${_updatesWhen(status.lastCheckedAt)}</small>
                    </div>
                    <button type="button" id="btn-install-update" ${installDisabled ? "disabled" : ""}>Run update</button>
                </div>
                <p id="updates-live-status" class="updates-live-status" role="status" aria-live="polite">${esc(installReason)}</p>
                ${status.checkError ? `<div class="updates-warning">${esc(status.checkError)} You can retry with Run update.</div>` : ""}
                ${!active && status.lastError ? `<div class="updates-warning">${esc(status.lastError)}</div>` : ""}
                <form id="updates-settings-form">
                    <label class="updates-toggle">
                        <input id="updates-auto-enabled" type="checkbox" ${status.enabled ? "checked" : ""}>
                        <span><strong>Automatic updates</strong><small>Checks main every ${esc(status.intervalSeconds)} seconds.</small></span>
                    </label>
                </form>
            </section>
            <details class="settings-panel updates-details">
                <summary>Update details</summary>
                <p>Version: ${esc(status.version)} · ${esc(status.taskName)}</p>
                <p>Run update also reinstalls the current version if needed. You can also run <code>update_app.ps1</code> from the installed app folder.</p>
                <button type="button" class="btn-outline" id="btn-check-updates" ${active ? "disabled" : ""}>Check now</button>
                ${_updatesAttemptHtml(lastAttempt, fallbackAttempt)}
            </details>
            ${remoteControl ? `<details class="settings-panel updates-details"><summary>Remote Flow testing · ${remoteControl.enabled ? "Enabled" : "Disabled"}</summary>` : ""}
            ${remoteControl ? `<section class="settings-panel remote-control-panel" aria-labelledby="remote-control-heading">
                <div class="section-header">
                    <div><h2 id="remote-control-heading">Signed remote Flow testing</h2><p>Accept only short-lived, signed requests to run one exact active Flow and show its local Expanded logs.</p></div>
                    <span class="badge ${remoteControl.enabled ? "badge-yellow" : "badge-muted"}">${remoteControl.enabled ? "Enabled" : "Disabled"}</span>
                </div>
                <div class="remote-control-warning"><strong>This is not a remote shell.</strong> GitHub carries only opaque IDs and a signature. Metronome never uploads names, logs, screenshots, files, paths, credentials, or report data. Turning this off prevents new commands but does not cancel a Flow already running.</div>
                <div class="updates-status-grid">
                    <article><span>Installation target</span><code>${esc(remoteControl.installation_id)}</code><small>Combine this with the Flow ID shown on the Flows page.</small></article>
                    <article><span>Run allowance</span><strong>${esc(remoteControl.remaining_runs)} of ${esc(remoteControl.rate_limit_per_hour)}</strong><small>Rolling one-hour limit · one remote run at a time</small></article>
                    <article><span>Last poll</span><strong>${esc(_updatesHumanize(remoteControl.last_poll?.status || "not checked"))}</strong><small>${remoteControl.last_poll?.checked_at ? _updatesWhen(remoteControl.last_poll.checked_at) : "Polling starts only after local enablement"}</small></article>
                    <article><span>Last command</span><strong>${esc(_updatesHumanize(remoteControl.last_command?.status || "none"))}</strong><small>${remoteControl.last_command ? `Flow #${esc(remoteControl.last_command.flow_id)} · Run #${esc(remoteControl.last_command.run_id || "not queued")}` : "No signed command has been accepted"}</small></article>
                </div>
                <form id="remote-control-settings-form">
                    <label class="updates-toggle">
                        <input id="remote-control-enabled" type="checkbox" ${remoteControl.enabled ? "checked" : ""}>
                        <span><strong>Allow signed remote Flow tests</strong><small>Polls the fixed metronome-control branch every ${esc(remoteControl.poll_interval_seconds)} seconds. The setting persists until disabled locally.</small></span>
                    </label>
                    <div class="updates-save-row">
                        <span>${remoteControl.last_poll?.reason_code ? `Last safe refusal: ${esc(_updatesHumanize(remoteControl.last_poll.reason_code))}` : "Only run_flow is accepted."}</span>
                        <div class="updates-action-row"><button type="submit" id="btn-save-remote-control">Save control setting</button><button type="button" class="btn-danger" id="btn-emergency-off" ${remoteControl.enabled ? "" : "disabled"}>Emergency off</button></div>
                    </div>
                </form>
            </section>` : ""}
            ${remoteControl ? "</details>" : ""}
        </div>
    `;
}

function _updatesCommitMatches(current, target) {
    const deployed = String(current || "").toLowerCase();
    const expected = String(target || "").toLowerCase();
    return Boolean(deployed && expected && (deployed.startsWith(expected) || expected.startsWith(deployed)));
}

function _stopUpdateReconnect() {
    if (window._updateReconnectTimer) clearTimeout(window._updateReconnectTimer);
    window._updateReconnectTimer = null;
    window._updateReconnect = null;
}

function _startUpdateReconnect(initialValue) {
    const initial = _normalizeUpdateStatus(initialValue);
    const initialRaw = _updatesRecord(initialValue);
    const activeAttempt = initial.activeAttempt || initialRaw.active_attempt || initialRaw;
    const targetCommit = _updatesAttemptTarget(activeAttempt) || initial.latestCommit || String(initialRaw.target_commit || "");
    const attemptId = _updatesAttemptId(activeAttempt) || initialRaw.attempt_id || null;
    _stopUpdateReconnect();
    window._updateReconnect = {
        targetCommit,
        attemptId,
        deadline: Date.now() + 10 * 60 * 1000,
        sawDisconnect: false,
    };

    const updateMessage = message => {
        const element = document.getElementById("updates-live-status");
        if (element) element.textContent = message;
    };

    const poll = async () => {
        const reconnect = window._updateReconnect;
        if (!reconnect) return;
        if (Date.now() >= reconnect.deadline) {
            updateMessage("The restart is taking longer than expected. Refresh later to see the durable update status.");
            toast("Update status timed out; the server-side attempt remains authoritative");
            _stopUpdateReconnect();
            return;
        }
        try {
            const raw = await api("/api/system/updates");
            const status = _normalizeUpdateStatus(raw);
            const latestAttempt = _updatesRecord(status.latestAttempt);
            const latestId = _updatesAttemptId(latestAttempt);
            const latestState = _updatesAttemptStatus(latestAttempt);
            const targetMatches = reconnect.targetCommit
                ? _updatesCommitMatches(status.currentCommit, reconnect.targetCommit)
                : status.upToDate === true;
            const attemptMatches = !reconnect.attemptId || String(latestId) === String(reconnect.attemptId);
            if (attemptMatches && ["failed", "error", "stopped", "cancelled"].includes(latestState)) {
                const error = latestAttempt.error_message || latestAttempt.error || status.lastError || "The updater reported a failed attempt.";
                updateMessage(`Update failed: ${error}`);
                toast("Update failed: " + error);
                _stopUpdateReconnect();
                const button = document.getElementById("btn-install-update");
                if (button) {
                    button.disabled = !status.readiness.ready;
                    button.textContent = "Run update";
                }
                return;
            }
            const receiptComplete = !reconnect.attemptId || ["succeeded", "completed"].includes(latestState);
            if (targetMatches && attemptMatches && receiptComplete && !_updatesAttemptActive(status.activeAttempt)) {
                updateMessage("Update completed. Reloading Metronome...");
                toast(`Metronome updated to ${_updatesShortCommit(status.currentCommit)}`);
                _stopUpdateReconnect();
                setTimeout(() => window.location.reload(), 700);
                return;
            }
            updateMessage(reconnect.sawDisconnect
                ? "Metronome is back. Verifying the installed commit..."
                : "Update launched. Waiting for the service restart...");
        } catch (_) {
            reconnect.sawDisconnect = true;
            updateMessage("Service is restarting. Reconnecting automatically...");
        }
        window._updateReconnectTimer = setTimeout(poll, reconnect.sawDisconnect ? 3000 : 2000);
    };

    updateMessage("Update launched. Waiting for the service restart...");
    window._updateReconnectTimer = setTimeout(poll, 1200);
}

async function _runUpdateAction(kind) {
    const button = document.getElementById(kind === "check" ? "btn-check-updates" : "btn-install-update");
    const live = document.getElementById("updates-live-status");
    if (button) {
        button.disabled = true;
        button.textContent = kind === "check" ? "Checking..." : "Launching...";
    }
    if (live) live.textContent = kind === "check" ? "Checking GitHub main..." : "Launching setup.ps1...";
    try {
        const endpoint = kind === "check" ? "/api/system/updates/check" : "/api/system/updates/apply";
        const result = await apiPost(endpoint);
        const status = _normalizeUpdateStatus(result);
        const launched = _updatesAttemptActive(status.activeAttempt)
            || ["launched", "launching", "updating"].includes(String(result.status || "").toLowerCase());
        if (launched) {
            toast("Update launched; Metronome will reconnect after the restart");
            _startUpdateReconnect(result);
            return;
        }
        if (status.checkError) throw new Error(status.checkError);
        toast(kind === "check"
            ? status.updateAvailable ? "Update available on GitHub main" : status.upToDate === true ? "Metronome is up to date" : "Version could not be confirmed"
            : "Update request completed");
        await navigate("updates");
    } catch (error) {
        if (kind === "apply" && [409, 503].includes(Number(error.status))) {
            toast("Update not started: " + error.message);
            await navigate("updates");
            return;
        }
        if (live) live.textContent = `${kind === "check" ? "Check" : "Install"} failed: ${error.message}`;
        toast(`${kind === "check" ? "Update check" : "Update install"} failed: ${error.message}`);
        if (button) {
            button.disabled = false;
            button.textContent = kind === "check" ? "Check now" : "Run update";
        }
    }
}

function bindUpdatesPage() {
    const form = document.getElementById("updates-settings-form");
    form?.addEventListener("change", async event => {
        event.preventDefault();
        const button = document.getElementById("updates-auto-enabled");
        if (button) {
            button.disabled = true;
        }
        try {
            await apiPut("/api/system/updates", _updatesSettingsPayload());
            toast("Automatic main updates setting saved");
            await navigate("updates");
        } catch (error) {
            toast("Update setting was not saved: " + error.message);
            if (button) {
                button.disabled = false;
                button.checked = Boolean(window._updatesStatus?.enabled);
            }
        }
    });
    document.getElementById("btn-check-updates")?.addEventListener("click", () => _runUpdateAction("check"));
    document.getElementById("btn-install-update")?.addEventListener("click", () => {
        _runUpdateAction("apply");
    });
    if (_updatesAttemptActive(window._updatesStatus?.activeAttempt) && !window._updateReconnectTimer) {
        _startUpdateReconnect(window._updatesStatus.raw);
    }
    const remoteForm = document.getElementById("remote-control-settings-form");
    remoteForm?.addEventListener("submit", async event => {
        event.preventDefault();
        const enabled = Boolean(document.getElementById("remote-control-enabled")?.checked);
        if (enabled && !window._remoteFlowControlStatus?.enabled && !confirm("Enable signed remote Flow testing on this PC? Up to three exact active Flows per hour may be started until you turn it off locally.")) return;
        const button = document.getElementById("btn-save-remote-control");
        if (button) { button.disabled = true; button.textContent = "Saving..."; }
        try {
            await apiPut("/api/system/remote-flow-control", { enabled });
            await window.refreshRemoteFlowControl?.();
            toast(enabled ? "Signed remote Flow testing enabled" : "Signed remote Flow testing disabled");
            await navigate("updates");
        } catch (error) {
            toast("Remote control setting was not saved: " + error.message);
            if (button) { button.disabled = false; button.textContent = "Save control setting"; }
        }
    });
    document.getElementById("btn-emergency-off")?.addEventListener("click", async () => {
        const button = document.getElementById("btn-emergency-off");
        button.disabled = true;
        try {
            await apiPut("/api/system/remote-flow-control", { enabled: false });
            await window.refreshRemoteFlowControl?.();
            toast("Signed remote Flow testing disabled; active work was not cancelled");
            await navigate("updates");
        } catch (error) {
            toast("Emergency off failed: " + error.message);
            button.disabled = false;
        }
    });
}

async function renderRefreshSchedule() {
    const [schedule, pipelineSettings, insightSettings] = await Promise.all([
        api("/api/system/refresh-schedule"),
        api("/api/pipelines/settings"),
        api("/api/pipeline-insights/settings"),
    ]);
    const insightWeekdays = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
    return `
        <div class="page-header">
            <h1>Refresh Schedule</h1>
            <span class="subtitle">Overall refresh at ${esc(schedule.refresh_time || "-")}</span>
        </div>
        <div class="section refresh-schedule-section">
            <div class="refresh-schedule-grid">
                <label class="refresh-schedule-field">
                    <span>Daily refresh time</span>
                    <input type="time" id="overall-refresh-time" value="${esc(schedule.refresh_time || "08:15")}" step="60">
                </label>
                <div class="refresh-schedule-status">
                    <span>Next run</span>
                    <strong>${schedule.next_run_at ? timeAgo(schedule.next_run_at) : "pending scheduler"}</strong>
                    ${schedule.next_run_at ? `<small title="${esc(formatDate(schedule.next_run_at))}">${esc(formatDate(schedule.next_run_at))}</small>` : ""}
                </div>
            </div>
            <div class="refresh-schedule-actions">
                <button id="btn-save-refresh-schedule">Save schedule</button>
                <button class="btn-outline" id="btn-run-overall-refresh">Run once now</button>
            </div>
        </div>
        <div class="section refresh-schedule-section">
            <div class="section-header"><div><h2>Full-pipeline refresh</h2><p>Controls the manual Flows → materialized views → Power BI action. Disabling this does not affect metadata scans or report-only refresh.</p></div></div>
            <label class="flow-check"><input type="checkbox" id="pipeline-refresh-enabled" ${pipelineSettings.enabled ? "checked" : ""}><span>Enable for all reports</span></label>
            <label class="refresh-schedule-field" style="margin-top:0.75rem"><span>Canary allowlist</span><textarea id="pipeline-refresh-allowlist" rows="5" placeholder="One report ID or exact report name per line">${esc((pipelineSettings.report_allowlist || []).join("\n"))}</textarea><small>Allowlisted reports can use the button while general enablement remains off.</small></label>
            <div class="refresh-schedule-actions"><button id="btn-save-pipeline-settings">Save full-pipeline settings</button></div>
        </div>
        <div class="section refresh-schedule-section">
            <div class="section-header"><div><h2>Pipeline Insights</h2><p>Runs cached relation samples first, then complete local-AI connection explanations. Both remain independently runnable from Scanner.</p></div></div>
            <div class="refresh-schedule-grid">
                <label class="flow-check"><input type="checkbox" id="pipeline-insights-samples" ${insightSettings.samples_scheduled ? "checked" : ""}><span>Schedule 15-row relation samples</span></label>
                <label class="flow-check"><input type="checkbox" id="pipeline-insights-explanations" ${insightSettings.explanations_scheduled ? "checked" : ""}><span>Schedule Pipeline explanations</span></label>
                <label class="refresh-schedule-field"><span>Weekday</span><select id="pipeline-insights-weekday">${insightWeekdays.map(day => `<option value="${day}" ${day === insightSettings.weekday ? "selected" : ""}>${day[0].toUpperCase() + day.slice(1)}</option>`).join("")}</select></label>
                <label class="refresh-schedule-field"><span>Local time</span><input type="time" id="pipeline-insights-time" value="${esc(insightSettings.time || "10:00")}" step="60"></label>
                <div class="refresh-schedule-status"><span>Next run</span><strong>${insightSettings.next_run_at ? timeAgo(insightSettings.next_run_at) : "not scheduled"}</strong></div>
            </div>
            <label class="refresh-schedule-field" style="margin-top:0.75rem"><span>Exact PostgreSQL relation exclusions</span><textarea id="pipeline-insights-exclusions" rows="5" placeholder="server:port/database/schema.relation">${esc((insightSettings.exclusions || []).join("\n"))}</textarea><small>One exact normalized server/database/schema.relation identity per line.</small></label>
            <div class="refresh-schedule-actions"><button id="btn-save-pipeline-insights-settings">Save Pipeline Insights schedule</button></div>
        </div>
    `;
}

function bindRefreshSchedulePage() {
    const input = document.getElementById("overall-refresh-time");
    const saveBtn = document.getElementById("btn-save-refresh-schedule");
    const runBtn = document.getElementById("btn-run-overall-refresh");
    const pipelineSave = document.getElementById("btn-save-pipeline-settings");
    const insightsSave = document.getElementById("btn-save-pipeline-insights-settings");

    if (saveBtn && input) {
        saveBtn.addEventListener("click", async () => {
            saveBtn.disabled = true;
            saveBtn.textContent = "Saving...";
            try {
                const updated = await apiPut("/api/system/refresh-schedule", { refresh_time: input.value });
                toast(updated.reschedule_error
                    ? `Refresh time saved for ${updated.refresh_time}; scheduler reschedule needs restart`
                    : `Refresh schedule saved for ${updated.refresh_time}`);
                await navigate("refreshschedule");
            } catch (err) {
                toast("Schedule save failed: " + err.message);
                saveBtn.disabled = false;
                saveBtn.textContent = "Save schedule";
            }
        });
    }

    if (runBtn) {
        runBtn.addEventListener("click", async () => {
            runBtn.disabled = true;
            runBtn.textContent = "Queueing...";
            try {
                await apiPost("/api/system/refresh-now");
                toast("Overall refresh queued; PBI sync launches first, then scan and probe run");
                await navigate("scanner");
            } catch (err) {
                toast("Refresh launch failed: " + err.message);
                runBtn.disabled = false;
                runBtn.textContent = "Run once now";
            }
        });
    }
    pipelineSave?.addEventListener("click", async () => {
        const values = document.getElementById("pipeline-refresh-allowlist").value
            .split(/\r?\n/).map(value => value.trim()).filter(Boolean)
            .map(value => /^\d+$/.test(value) ? Number(value) : value);
        pipelineSave.disabled = true;
        pipelineSave.textContent = "Saving...";
        try {
            await apiPut("/api/pipelines/settings", {
                enabled: document.getElementById("pipeline-refresh-enabled").checked,
                report_allowlist: values,
            });
            toast("Full-pipeline settings saved.");
            await navigate("refreshschedule");
        } catch (err) {
            toast("Full-pipeline settings were not saved: " + err.message);
            pipelineSave.disabled = false;
            pipelineSave.textContent = "Save full-pipeline settings";
        }
    });
    insightsSave?.addEventListener("click", async () => {
        const exclusions = document.getElementById("pipeline-insights-exclusions").value
            .split(/\r?\n/).map(value => value.trim()).filter(Boolean);
        insightsSave.disabled = true;
        insightsSave.textContent = "Saving...";
        try {
            const updated = await apiPut("/api/pipeline-insights/settings", {
                samples_scheduled: document.getElementById("pipeline-insights-samples").checked,
                explanations_scheduled: document.getElementById("pipeline-insights-explanations").checked,
                weekday: document.getElementById("pipeline-insights-weekday").value,
                time: document.getElementById("pipeline-insights-time").value,
                exclusions,
            });
            toast(updated.reschedule_error
                ? "Pipeline Insights settings saved; scheduler reschedule needs restart."
                : "Pipeline Insights schedule saved.");
            await navigate("refreshschedule");
        } catch (err) {
            toast("Pipeline Insights schedule was not saved: " + err.message);
            insightsSave.disabled = false;
            insightsSave.textContent = "Save Pipeline Insights schedule";
        }
    });
}


// ── Configurable website report flows ──

const _FLOW_WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
// The schedule above is trigger 1; the API accepts 23 more.
const _FLOW_MAX_TRIGGERS = 24;

function _flowStatusBadge(status) {
    const key = String(status || "draft").toLowerCase();
    const cls = ["succeeded"].includes(key) ? "badge-green"
        : ["failed"].includes(key) ? "badge-red"
        : ["queued", "claimed", "running"].includes(key) ? "badge-yellow"
        : "badge-muted";
    const label = key[0].toUpperCase() + key.slice(1).replaceAll("_", " ");
    return `<span class="badge ${cls}">${esc(label)}</span>`;
}

function _flowEmptyState(catalog) {
    const hasSites = catalog.sites.some(site => site.enabled);
    const hasReports = catalog.reports.some(report => report.enabled);
    const action = `<button class="btn-primary" id="flow-create-empty">Create flow</button>${!hasSites
        ? '<button class="btn-secondary" id="flow-add-site-empty">Add website</button>'
        : !hasReports ? '<button class="btn-secondary" id="flow-scan-empty">Scan the catalog</button>' : ''}`;
    const copy = !hasSites
        ? "Start from Outlook or an existing CSV/Excel file now, or add a website for authenticated report downloads."
        : !hasReports
            ? "Outlook and file sources are ready now. Scan the website catalog before creating a website-report flow."
            : "Choose Outlook, an existing file, or a discovered website report, then configure scheduling and SQL.";
    return `
        <div class="flow-empty">
            <h2>Build the first data flow</h2>
            <p>${copy} Configuration stays in this machine's SQLite database.</p>
            <div class="flow-empty-actions">${action}</div>
        </div>`;
}

function _flowSourcePickerHtml(catalog) {
    const portalReady = catalog.sites.some(site => site.enabled)
        && catalog.reports.some(report => report.enabled && !report.stale && report.automation?.kind !== "recorded_route");
    return `
        <div class="flow-form-section">
            <div class="flow-section-head"><h2>Choose a flow source</h2><p>The source controls how Metronome acquires the data. Storage, transformation, scheduling, and SQL handoff stay consistent.</p></div>
            <div class="flow-source-grid">
                <button type="button" class="flow-source-card" id="flow-source-outlook">
                    <strong>Outlook</strong><span>Find the newest matching Inbox email and process its single CSV or Excel workbook attachment.</span>
                </button>
                <button type="button" class="flow-source-card" id="flow-source-file">
                    <strong>From file</strong><span>Read one exact CSV or Excel path on the worker, keep private snapshots, and process it on a schedule.</span>
                </button>
                <button type="button" class="flow-source-card" id="flow-source-python"><strong>Python scripts</strong><span>Run scripts on a schedule, or have them produce a final CSV or Excel file or SQL table.</span></button>
                <button type="button" class="flow-source-card" id="flow-source-html"><strong>HTML report</strong><span>Opens the HTML Reports tab: paste a report's repository link, then choose when it refreshes.</span></button>
                <button type="button" class="flow-source-card" id="flow-source-record"><strong>Record a portal flow</strong><span>Record a report in ASAP or GSCM, review its actions, then validate and schedule it.</span></button>
                <button type="button" class="flow-source-card" id="flow-source-portal" ${portalReady ? "" : "disabled"}>
                    <strong>Website report</strong><span>${portalReady ? "Download a discovered ASAP report or GSCM bookmark." : "Add and scan a website before creating this category."}</span>
                </button>
            </div>
            <div class="flow-builder-actions"><button type="button" class="btn-secondary" id="flow-source-cancel">Cancel</button></div>
        </div>`;
}

function _flowListHtml(flows, workers, catalog, runs = []) {
    if (!flows.length) return _flowEmptyState(catalog);
    const ownerFilter = _flowOwnerFilter();
    const ownerControl = _flowOwnerFilterHtml(flows, ownerFilter);
    const filters = _flowListFilters(flows);
    const narrowed = Object.values(filters).some(value => value !== "all");
    const filterControls = `<div class="flow-list-filters" role="group" aria-label="Filter flows">${_flowFiltersHtml(flows, filters)}<button type="button" class="btn-sm btn-outline" id="flow-filters-clear" ${narrowed || ownerFilter !== "all" ? "" : "hidden"}>Clear filters</button></div>`;
    const classification = window._flowsState?.classification === "draft" ? "draft" : "production";
    const total = flows.filter(flow => (flow.classification || "production") === classification).length;
    flows = flows.filter(flow => _flowMatchesOwner(flow, ownerFilter) && _flowMatchesFilters(flow, filters));
    const classified = flows.filter(flow => (flow.classification || "production") === classification);
    const productionCount = flows.filter(flow => (flow.classification || "production") === "production").length;
    const draftCount = flows.length - productionCount;
    const classificationTabs = `<div class="flow-classification-tabs" role="tablist" aria-label="Flow classification">
        <button type="button" role="tab" data-flow-classification="production" aria-selected="${classification === "production"}" class="${classification === "production" ? "active" : ""}">Production <span>${productionCount}</span></button>
        <button type="button" role="tab" data-flow-classification="draft" aria-selected="${classification === "draft"}" class="${classification === "draft" ? "active" : ""}">Draft flows <span>${draftCount}</span></button>
    </div>`;
    const toolbar = `<div class="flow-list-toolbar">${classificationTabs}${ownerControl}${filterControls}</div>`;
    if (!classified.length) {
        const kind = classification === "draft" ? "draft" : "production";
        const person = (window._flowsState?.people || []).find(item => String(item.id) === ownerFilter);
        const heading = narrowed ? `No ${kind} flows match these filters` : ownerFilter === "unassigned" ? `No unassigned ${kind} flows` : person ? `No ${kind} flows for ${esc(person.name)}` : `No ${kind} flows`;
        return `${toolbar}<div class="flow-empty"><h2>${heading}</h2><p>${narrowed ? "Clear filters to see every Flow." : ownerFilter === "all" ? "Move a Flow here from its More menu." : "Choose All users to see every Flow."}</p></div>`;
    }
    const opened = _flowOpenGroups();
    const rows = classified.map(flow => _flowRowModel(flow, runs, catalog));
    const online = workers.filter(worker => worker.status !== "offline").length;
    const executing = rows.filter(row => row.activeRun);
    return `${toolbar}<section id="flow-execution-pane" class="flow-execution-pane" aria-labelledby="flow-execution-heading" ${executing.length ? "" : "hidden"}>
            <div class="flow-execution-heading"><h2 id="flow-execution-heading">Flows in execution</h2><span id="flow-execution-count">${executing.length} active</span></div>
            <div id="flow-execution-scroll" class="flow-table-wrap flow-execution-scroll" role="region" aria-label="Flows in execution" tabindex="0">
                <table class="flow-table flow-execution-table"><thead><tr>${_flowSortColumns().map(([,label]) => `<th scope="col">${label}</th>`).join("")}<th scope="col">Actions</th></tr></thead>
                <tbody id="flow-execution-rows">${executing.map(_flowRowHtml).join("")}</tbody></table>
            </div>
        </section>
        <div class="flow-status-strip"><span>${classified.length === total ? `<strong>${total}</strong> ${classification} flow${total === 1 ? "" : "s"}` : `Showing <strong>${classified.length}</strong> of ${total} ${classification} flow${total === 1 ? "" : "s"}`}</span><span id="flow-worker-count"><strong>${online}</strong> online workers</span><span>Newest 3 producing runs retained; active recovery files stay protected.</span><span id="flow-activity-connection" role="status"></span></div>
        <div class="flow-table-wrap"><table class="flow-table flow-grouped-table">
        <thead><tr>${_flowSortHeaders()}</tr></thead>
        ${_flowGroups().map(group => {
            const items = _flowSortRows(rows.filter(row => row.group === group), _flowSortState());
            if (!items.length) return "";
            const active = items.filter(row => row.activeRun).length;
            const failed = items.filter(row => row.flow.last_status === "failed").length;
            return `<tbody class="flow-group-heading"><tr><th colspan="9" scope="rowgroup"><button type="button" class="flow-group-toggle" id="flow-group-${group}" data-group="${group}" aria-expanded="${opened.has(group)}" aria-controls="flow-group-rows-${group}"><span aria-hidden="true">${opened.has(group) ? "▾" : "▸"}</span> ${group} <span class="flow-group-count">${items.length}</span><small class="flow-group-active" ${active ? "" : "hidden"}>${active} active runs</small><small class="flow-group-failed" ${failed ? "" : "hidden"}>${failed} failed</small></button></th></tr></tbody>
            <tbody id="flow-group-rows-${group}" ${opened.has(group) ? "" : "hidden"}>${items.filter(row => !row.activeRun).map(_flowRowHtml).join("")}</tbody>`;
        }).join("")}</table></div>`;
}

// The host PC (the machine running Metronome) manages Users and every Flow.
// The server enforces both rules; an unknown identity (previews) shows all controls.
function _isHostPc() {
    const me = window._currentUser;
    return !me || me.is_host !== false;
}

function _flowCanEdit(flow) {
    const me = window._currentUser;
    if (_isHostPc()) return true;
    return !!flow?.owner_person_id && flow.owner_person_id === me.person_id;
}

// "all", "unassigned" or a person's id, kept for this browser tab.
function _flowOwnerFilter() {
    if (!Object.prototype.hasOwnProperty.call(window, "_flowOwnerFilterMemory")) {
        let value = "all";
        try { value = sessionStorage.getItem("metronome.flowOwner") || "all"; } catch (_) {}
        window._flowOwnerFilterMemory = value;
    }
    const value = window._flowOwnerFilterMemory;
    const people = window._flowsState?.people || [];
    return value === "unassigned" || people.some(person => String(person.id) === value) ? value : "all";
}

// From the dashboard's failed-Flows number: the list opens on the Flows of that user
// ("all", "unassigned" or a person's id) whose last run failed, and nothing else filtered.
// A failed report refresh is not in that list: ``reports`` opens the HTML Reports tab, which shows it.
function _flowShowFailed(owner, reports = false) {
    if (reports) {
        window._flowsReturnView = "html";
        location.hash = "#flows";
        return;
    }
    delete window._flowsReturnView;
    window._flowFilterMemory = {result: "failed"};
    window._flowOwnerFilterMemory = String(owner);
    window._flowOpenMatches = true;
    try {
        sessionStorage.setItem("metronome.flowFilters", JSON.stringify(window._flowFilterMemory));
        sessionStorage.setItem("metronome.flowOwner", String(owner));
    } catch (_) {}
    location.hash = "#flows";
}

function _flowMatchesOwner(flow, filter) {
    if (filter === "all") return true;
    if (filter === "unassigned") return !flow.owner_person_id;
    return String(flow.owner_person_id || "") === filter;
}

function _flowOwnerFilterHtml(flows, filter) {
    const people = window._flowsState?.people || [];
    const me = window._currentUser;
    const count = value => flows.filter(flow => _flowMatchesOwner(flow, value)).length;
    const option = (value, label) => `<option value="${esc(value)}" data-label="${esc(label)}" ${filter === value ? "selected" : ""}>${esc(label)} (${count(value)})</option>`;
    return `<label class="flow-owner-filter"><span>User</span><select id="flow-owner-filter" aria-label="Show flows for user">
        ${option("all", "All users")}${people.map(person => option(String(person.id), person.id === me?.person_id ? `${person.name} (you)` : person.name)).join("")}${option("unassigned", "Unassigned")}
    </select></label>`;
}

// Source, Active, Last run, Scheduled and Database filters: [label, "all" label, choices].
function _flowFilterOptions(flows) {
    const databases = [...new Set(flows.filter(flow => flow.sql_handoff_enabled && flow.sql_database).map(flow => flow.sql_database))]
        .sort((a, b) => a.localeCompare(b, undefined, {sensitivity: "base"}));
    return {
        source: ["Source", "All sources", _flowGroups().filter(group => flows.some(flow => _flowSourceGroup(flow) === group)).map(group => [group, group])],
        active: ["Active", "Active and inactive", [["active", "Active"], ["inactive", "Inactive"]]],
        result: ["Last run", "Any result", [["succeeded", "Succeeded"], ["failed", "Failed"]]],
        schedule: ["Scheduled", "Any day", [["today", "Today"], ["tomorrow", "Tomorrow"], ["next3", "Next 3 days"]]],
        database: ["Database", "All databases", [...databases.map(name => [`db:${name}`, name]), ["none", "No SQL output"]]],
    };
}

// Each filter's selection, kept for this browser tab; "all" when unset or no longer offered.
function _flowListFilters(flows) {
    if (!Object.prototype.hasOwnProperty.call(window, "_flowFilterMemory")) {
        let value = null;
        try { value = JSON.parse(sessionStorage.getItem("metronome.flowFilters") || "null"); } catch (_) {}
        window._flowFilterMemory = value && typeof value === "object" ? value : {};
    }
    return Object.fromEntries(Object.entries(_flowFilterOptions(flows)).map(([key, [, , choices]]) => {
        const value = window._flowFilterMemory[key];
        return [key, choices.some(([choice]) => choice === value) ? value : "all"];
    }));
}

function _flowMatchesFilters(flow, filters) {
    // Days from today in Dubai with a trigger; the server leaves paused Flows empty.
    const days = flow.scheduled_day_offsets || [];
    const database = flow.sql_handoff_enabled && flow.sql_database ? `db:${flow.sql_database}` : "none";
    return (filters.source === "all" || _flowSourceGroup(flow) === filters.source)
        && (filters.active === "all" || (filters.active === "active") === !!flow.enabled)
        && (filters.result === "all" || _flowLastResult(flow) === filters.result)
        && (filters.schedule === "all" || (filters.schedule === "next3" ? days.length > 0 : days.includes(filters.schedule === "today" ? 0 : 1)))
        && (filters.database === "all" || database === filters.database);
}

// The latest finished run's status: starting a run never moves a Flow out of a Last run filter.
function _flowLastResult(flow) {
    return flow.last_result !== undefined ? flow.last_result : flow.last_status;
}

function _flowFiltersHtml(flows, filters) {
    return Object.entries(_flowFilterOptions(flows)).map(([key, [label, all, choices]]) =>
        `<label class="flow-list-filter"><span>${label}</span><select id="flow-filter-${key}" data-flow-filter="${key}" aria-label="${label}"${key === "schedule" ? ' title="Days in Dubai time. Paused Flows are not scheduled."' : ""}><option value="all">${all}</option>${choices.map(([value, text]) => `<option value="${esc(value)}" ${filters[key] === value ? "selected" : ""}>${esc(text)}</option>`).join("")}</select></label>`).join("");
}

// The Flows the list shows: the selected tab, user and filters.
function _flowVisibleFlows() {
    const state = window._flowsState;
    const flows = state?.flows || [];
    const classification = state?.classification === "draft" ? "draft" : "production";
    const owner = _flowOwnerFilter();
    const filters = _flowListFilters(flows);
    return flows.filter(flow => (flow.classification || "production") === classification
        && _flowMatchesOwner(flow, owner) && _flowMatchesFilters(flow, filters));
}

// After an inline reassignment the row stays put, so the host can keep working
// down a filtered list; only the per-user counts change.
function _flowRefreshOwnerFilterCounts() {
    const flows = window._flowsState?.flows || [];
    document.querySelectorAll("#flow-owner-filter option").forEach(option => {
        option.textContent = `${option.dataset.label} (${flows.filter(flow => _flowMatchesOwner(flow, option.value)).length})`;
    });
}

function _flowSizeExecutionPane() {
    const pane = document.getElementById("flow-execution-pane");
    if (!pane || pane.hidden) return;
    const scroller = document.getElementById("flow-execution-scroll");
    const rows = Array.from(document.getElementById("flow-execution-rows").children).slice(0, 3);
    const height = rows.reduce((sum, row) => sum + row.getBoundingClientRect().height, 0)
        + scroller.querySelector("thead").getBoundingClientRect().height + 2;
    scroller.style.setProperty("--flow-execution-height", `${Math.ceil(height)}px`);
}

function _flowWatchExecutionPane() {
    const pane = document.getElementById("flow-execution-pane");
    if (!pane) return;
    _flowSizeExecutionPane();
    if (!window._flowExecutionObserver && typeof ResizeObserver !== "undefined") {
        const observer = new ResizeObserver(_flowSizeExecutionPane);
        observer.observe(pane.querySelector("table"));
        window._flowExecutionObserver = observer;
    }
}

function _flowSyncExecutionRows(active) {
    const target = document.getElementById("flow-execution-rows");
    if (!target) return;
    const state = window._flowsState;
    const allRows = Array.from(document.querySelectorAll("tr[data-flow-id]"));
    const byId = new Map(allRows.map(row => [Number(row.dataset.flowId), row]));
    const focused = document.activeElement;
    let movedFocus = false;
    for (const row of allRows) {
        const id = Number(row.dataset.flowId);
        const destination = active.has(id) ? target : document.getElementById(`flow-group-rows-${row.dataset.flowGroup}`);
        if (!destination || row.parentElement === destination) continue;
        movedFocus ||= row.contains(focused);
        if (destination === target) target.appendChild(row);
        else {
            const ordered = _flowSortRows(state.flows.map(flow => _flowRowModel(flow, [], state.catalog))
                .filter(model => model.group === row.dataset.flowGroup), _flowSortState());
            const after = ordered.slice(ordered.findIndex(model => model.flow.id === id) + 1);
            const next = after.map(model => byId.get(model.flow.id)).find(node => node?.parentElement === destination);
            destination.insertBefore(row, next || null);
        }
    }
    const pane = document.getElementById("flow-execution-pane");
    pane.hidden = target.children.length === 0;
    document.getElementById("flow-execution-count").textContent = `${target.children.length} active`;
    if (movedFocus && focused?.isConnected) focused.focus({preventScroll: true});
    _flowWatchExecutionPane();
}

function _flowGroups() { return ["ASAP", "GSCM", "Outlook", "Local", "Python", "HTML", "Web"]; }

function _flowOpenGroups() {
    if (window._flowOpenGroupMemory) return window._flowOpenGroupMemory;
    let value = [];
    try { value = JSON.parse(sessionStorage.getItem("metronome.flowGroups") || "[]"); } catch (_) {}
    return window._flowOpenGroupMemory = new Set(Array.isArray(value) ? value.filter(item => _flowGroups().includes(item)) : []);
}

function _flowEmailStatusText(email) {
    if (!email) return "";
    const detail = email.detail ? `: ${email.detail}` : "";
    switch (email.status) {
        case "pending": return `Email: handed to Outlook, waiting for its receipt${detail}`;
        case "submitted": return `Email submitted by Outlook${detail}`;
        case "failed": return `Email not sent${detail}`;
        case "unknown": return `Email: no Outlook receipt within 24 hours${detail}`;
        case "skipped": return `Email skipped${detail}`;
        default: return "Email: not attempted yet";
    }
}

// HTML report refresh Flows in the list: links, mode and what Run does.
function _flowHtmlLinksHtml(config) {
    const links = [
        config.site_url ? `<a href="${esc(config.site_url)}" target="_blank" rel="noopener noreferrer">Site</a>` : "",
        config.repository_url ? `<a href="${esc(config.repository_url)}" target="_blank" rel="noopener noreferrer">Repository</a>` : "",
    ].filter(Boolean);
    return links.length ? `<small class="flow-html-links">${links.join(" · ")}</small>` : "";
}

function _flowSourceGroup(flow) {
    return flow.html_report ? "HTML" : flow.source_type === "file" ? "Local" : flow.source_type === "outlook" ? "Outlook" : flow.source_type === "python" ? "Python" : ({asap_portal: "ASAP", gscm_portal: "GSCM"}[flow.source_adapter] || "Web");
}

function _flowRowModel(flow, runs = [], catalog = {}) {
    const group = _flowSourceGroup(flow);
    const scripts = _flowPythonScriptNames(flow);
    const source = group === "HTML" ? flow.html_report.report_key : group === "Local" ? flow.local_file_path : group === "Outlook" ? flow.outlook_subject_contains : group === "Python" ? scripts.join(" → ") : (flow.category_path?.length ? flow.category_path.join(" › ") : flow.report_name || flow.site_name);
    const type = group === "HTML" ? "HTML report refresh" : group === "Python" ? flow.python_run_mode === "run" ? `Runs ${scripts.length} script(s)` : `${scripts.length} script(s) → ${flow.sql_handoff_enabled ? "SQL" : String(flow.file_format || "csv").toUpperCase()}` : ["Local", "Outlook"].includes(group) ? "CSV / Excel" : ((catalog.asap_download_types || []).find(item => item.key === flow.asap_download_type)?.label || String(flow.file_format || "csv").toUpperCase());
    const destination = group === "Local" ? "Private snapshots" : flow.folder_relative ? `${flow.folder_relative} / Downloads` : flow.target_folder;
    const to = flow.python_run_mode === "run" ? "—" : flow.sql_handoff_enabled ? [flow.sql_database, flow.sql_schema, flow.sql_table].filter(Boolean).join(".") : destination;
    const schedule = _flowScheduleLabel(flow);
    const activeRun = runs.find(run => run.flow_id === flow.id && ["queued", "claimed", "running"].includes(run.status));
    return {flow, group, name: flow.name, source, owner: flow.owner_name, type, to, destination, browser: ["Local", "Outlook", "Python", "HTML"].includes(group) ? null : flow.browser_mode, schedule, lastRun: flow.last_run_at, active: !!flow.enabled, activeRun};
}

function _flowPythonScriptNames(flow) {
    // "name args (N values)": the script basename, a space and its trimmed arguments when present,
    // then the count of values (one run per value) when the row has any.
    const scripts = Array.isArray(flow?.python_scripts) ? flow.python_scripts : [];
    const scriptArguments = Array.isArray(flow?.python_script_arguments) ? flow.python_script_arguments : [];
    const scriptValues = Array.isArray(flow?.python_script_values) ? flow.python_script_values : [];
    return scripts.map((path, index) => {
        const parts = [String(path).split(/[\\/]/).pop() || String(path)];
        const extra = String(scriptArguments[index] ?? "").trim();
        if (extra) parts.push(extra);
        const values = Array.isArray(scriptValues[index]) ? scriptValues[index] : [];
        if (values.length) parts.push(`(${values.length} value${values.length === 1 ? "" : "s"})`);
        return parts.join(" ");
    });
}

function _flowRowHtml(row) {
    const {flow, activeRun} = row;
    const editable = _flowCanEdit(flow);
    const locked = editable ? "" : `disabled title="${esc(flow.owner_name ? `Only ${flow.owner_name} or the host PC can change this Flow` : "Only the host PC can change an unassigned Flow")}"`;
    const button = (cls, label, extra = "") => `<button type="button" class="btn-sm ${cls}" data-id="${flow.id}" data-flow-focus="${cls}-${flow.id}" ${extra}>${label}</button>`;
    return `<tr data-flow-id="${flow.id}" data-flow-group="${row.group}">
        <td class="flow-name-cell"><strong>${esc(flow.name)}</strong>${window._remoteFlowControlStatus?.enabled && flow.enabled ? `<small class="remote-control-code">Remote target: ${esc(window._remoteFlowControlStatus.installation_id)}:${esc(flow.id)}</small>` : ""}<div class="flow-row-progress" ${activeRun ? "" : "hidden"}>${_flowRowProgressHtml(activeRun)}</div></td>
        <td><label class="flow-switch" title="${flow.schedule_type === "manual" ? "Choose a schedule to activate this flow" : "Activate or pause this flow"}"><input class="flow-enabled-switch" data-flow-focus="active-${flow.id}" type="checkbox" aria-label="Active: ${esc(flow.name)}" data-id="${flow.id}" ${flow.enabled ? "checked" : ""} ${flow.schedule_type === "manual" || !editable ? "disabled" : ""}><span aria-hidden="true"></span></label></td>
        <td>${_isHostPc() ? `<select class="flow-inline-edit" data-id="${flow.id}" data-field="owner_person_id" data-flow-focus="owner-${flow.id}" aria-label="Owner: ${esc(flow.name)}"><option value="">Unassigned</option>${(window._flowsState?.people || []).map(person => `<option value="${person.id}" ${person.id === flow.owner_person_id ? "selected" : ""}>${esc(person.name)}</option>`).join("")}</select>` : `<span class="flow-owner-name">${flow.owner_name ? esc(flow.owner_name) : '<span class="flow-muted">Unassigned</span>'}</span>`}</td>
        <td class="flow-path-cell">${esc(row.source || "—")}${flow.html_report ? _flowHtmlLinksHtml(flow.html_report) : ""}</td>
        <td>${flow.html_report ? "HTML report refresh" : flow.source_type === "python" ? flow.python_run_mode === "run" ? `Runs ${_flowPythonScriptNames(flow).length} script(s)<small>No output file</small>` : `${_flowPythonScriptNames(flow).length} Python script(s)<small>${flow.sql_handoff_enabled ? "Final CSV → SQL" : `Final ${esc(String(flow.file_format || "csv").toUpperCase())} file`}</small>` : flow.source_type === "outlook" ? `CSV or Excel attachment<small>Original filename · default Inbox</small>` : flow.source_type === "file" ? `CSV or Excel file<small>${flow.local_file_worksheet ? `Worksheet: ${esc(flow.local_file_worksheet)} · ` : ""}Private snapshots · latest 3</small>` : `${esc(flow.download_mode === "one_per_period" || flow.download_mode === "one_per_week" ? `One ${((window._flowsState?.catalog?.asap_download_types || []).find(item => item.key === flow.asap_download_type)?.label || String(flow.file_format || "csv").toUpperCase())} every ${flow.window_weeks || 1} week(s)` : `${flow.export_views?.length || 1} ${((window._flowsState?.catalog?.asap_download_types || []).find(item => item.key === flow.asap_download_type)?.label || String(flow.file_format || "csv").toUpperCase())} export(s)`)}<small>${flow.period_strategy === "none" ? "No period prompt" : flow.period_strategy === "latest" ? "Start to latest available" : flow.period_strategy === "rolling" ? "Rolling window" : "Fixed start + end"}</small>`}${(flow.source_type === "python" && flow.python_run_mode === "run") || flow.html_report ? "" : `<small>${flow.output_mode === "direct_replace" ? "Direct files · exact-name replacement" : "Run folders · newest 3"}</small>`}${flow.html_report ? "" : `<small>${esc(row.to || "")}${flow.sql_handoff_enabled ? ` · SQL ${esc(flow.sql_mode)}` : ""}${flow.email_delivery?.enabled ? ` · Email ${flow.email_delivery.recipients?.length || 0} recipient(s)` : ""}</small>`}</td>
        <td>${["outlook", "file", "python"].includes(flow.source_type) ? "—" : `<select class="flow-inline-edit" data-id="${flow.id}" data-field="browser_mode" data-flow-focus="browser-${flow.id}" aria-label="Browser: ${esc(flow.name)}" ${locked}><option value="headless" ${flow.browser_mode !== "headed" ? "selected" : ""}>Headless</option><option value="headed" ${flow.browser_mode === "headed" ? "selected" : ""}>Headed</option></select>`}</td>
        <td>${esc(_flowScheduleLabel(flow))}</td>
        <td><div class="flow-last-run">${_flowLastRunHtml(activeRun || { status: flow.last_status, created_at: flow.last_run_at })}</div>${flow.sql_reconciliation_required && flow.sql_mode === "append" ? '<small class="flow-error">SQL reconciliation required</small>' : ""}</td>
        <td class="flow-row-actions">${button("flow-run", activeRun?.status === "queued" ? "Start now" : activeRun ? "Running" : "Run", `data-idle-label="Run" ${activeRun && activeRun.status !== "queued" ? "disabled" : ""}`)}<button class="btn-sm btn-outline btn-danger-outline flow-stop" type="button" data-id="${flow.id}" data-flow-focus="flow-stop-${flow.id}" ${activeRun ? "" : "hidden"}>Stop</button>${button("flow-edit", editable ? "Edit" : "View", editable ? "" : `aria-label="View ${esc(flow.name)} (read only)"`)}<details class="flow-row-menu"><summary aria-label="More actions: ${esc(flow.name)}" data-flow-focus="more-${flow.id}">More</summary><div>${button("flow-history", "Run history")}${button("flow-open-folder", "Open folder")}${flow.flow_folder ? button("flow-standalone-status", "Flow files") : ""}${editable ? button("flow-classification", (flow.classification || "production") === "draft" ? "Move to Production" : "Move to Draft", `data-classification="${(flow.classification || "production") === "draft" ? "production" : "draft"}"`) : ""}${editable && flow.sql_reconciliation_required && flow.sql_mode === "append" ? button('flow-sql-reconciled', 'Acknowledge SQL reconciliation') : ''}${editable ? `<button class="btn-sm btn-outline btn-danger-outline flow-delete" type="button" data-id="${flow.id}" data-flow-focus="flow-delete-${flow.id}">Delete</button>` : ""}</div></details></td>
    </tr>`;
}

function _flowSortColumns() {
    return [["name", "Flow"], ["active", "Active"], ["owner", "Owner"], ["source", "Source"], ["type", "Type"], ["browser", "Browser"], ["schedule", "Schedule"], ["lastRun", "Last run"]];
}

function _flowValidSort(value) {
    return value && _flowSortColumns().some(([key]) => key === value.key) && ["asc", "desc"].includes(value.direction) ? {key: value.key, direction: value.direction} : null;
}

function _flowSortState() {
    if (!Object.prototype.hasOwnProperty.call(window, "_flowSortMemory")) {
        let value = null;
        try { value = JSON.parse(sessionStorage.getItem("metronome.flowSort") || "null"); } catch (_) {}
        window._flowSortMemory = _flowValidSort(value);
    }
    return window._flowSortMemory;
}

function _flowNextSort(current, key) {
    const first = key === "lastRun" ? "desc" : "asc";
    if (current?.key !== key) return {key, direction: first};
    return current.direction === first ? {key, direction: first === "asc" ? "desc" : "asc"} : null;
}

function _flowSortRows(rows, state) {
    const sort = _flowValidSort(state);
    if (!sort) return [...rows];
    const value = row => {
        const raw = row[sort.key];
        if (raw === null || raw === undefined || raw === "") return null;
        if (sort.key === "lastRun") { const date = Date.parse(raw); return Number.isFinite(date) ? date : null; }
        return sort.key === "active" ? Number(raw) : String(raw).trim() || null;
    };
    return rows.map((row, index) => ({row, index, value: value(row)})).sort((a, b) => {
        if (a.value === null || b.value === null) return a.value === b.value ? a.index - b.index : a.value === null ? 1 : -1;
        const compared = typeof a.value === "number" ? a.value - b.value : a.value.localeCompare(b.value, undefined, {numeric: true, sensitivity: "base"});
        return (sort.direction === "desc" ? -compared : compared) || a.index - b.index;
    }).map(item => item.row);
}

function _flowSortHeaders() {
    const state = _flowSortState();
    return _flowSortColumns().map(([key, label]) => {
        const active = state?.key === key;
        const next = _flowNextSort(state, key);
        const hint = next ? `Sort ${label} ${next.direction === "asc" ? "ascending" : "descending"}` : "Restore original order";
        return `<th scope="col"${active ? ` aria-sort="${state.direction === "asc" ? "ascending" : "descending"}"` : ""}><button type="button" class="flow-sort" id="flow-sort-${key}" data-key="${key}" title="${hint}">${label}<span aria-hidden="true">${active ? state.direction === "asc" ? " ↑" : " ↓" : " ↕"}</span></button></th>`;
    }).join("") + '<th scope="col">Actions</th>';
}

function _flowScheduleLabel(flow) {
    const label = _flowMainScheduleLabel(flow);
    const more = flow.schedule_type === "manual" ? 0 : (flow.additional_triggers || []).length;
    return more ? `${label} + ${more} more trigger${more === 1 ? "" : "s"}` : label;
}

function _flowMainScheduleLabel(flow) {
    if (flow.schedule_type === "monthly") return `Monthly · day ${flow.schedule_day}`;
    if (flow.schedule_type === "weekly") {
        const names = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
            .filter(day => (flow.schedule_days || []).includes(day)).map(day => day[0].toUpperCase() + day.slice(1) + "s");
        return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0] || "Weekly";
    }
    return flow.schedule_type === "daily" ? "Daily" : "Manual";
}

function _flowLastRunHtml(run) {
    return `<span class="flow-run-status">${_flowStatusBadge(run?.status)}${run?.status === "queued" ? " · Waiting" : ""}</span><small>${run?.created_at ? esc(timeAgo(run.created_at)) : "Not run yet"}</small>`;
}

function _flowWorkerProgressHtml(runner, index) {
    const known = Number.isFinite(runner.total) && runner.total > 0;
    const done = known ? Math.max(0, Math.min(runner.total, runner.completed || 0)) : 0;
    const phases = (runner.phases || []).map(phase => `<span class="flow-progress-phase" style="flex:${phase.total}" title="${esc(phase.label)}: ${phase.completed} / ${phase.total}"><span style="width:${Math.max(0, Math.min(100, phase.completed / phase.total * 100))}%"></span></span>`).join("");
    return `<div class="flow-worker-heading"><span class="flow-workers"><span class="flow-worker-emoji" role="img" aria-label="Automation worker running" style="--worker-delay:${index * -0.17}s">🤖</span><span title="${esc(runner.id)}">${esc(runner.id)}</span></span><span class="flow-worker-assignment">${esc(runner.label || "Run progress")}</span></div>
        <div class="flow-progress-track ${known ? "" : "flow-progress-unknown"}" role="progressbar" aria-label="${esc(runner.id)} progress" aria-valuemin="0" ${known ? `aria-valuemax="${runner.total}" aria-valuenow="${done}" aria-valuetext="${done} of ${runner.total} steps completed"` : 'aria-valuetext="Working"'}>${phases}</div>
        <div class="flow-progress-message" title="${esc(runner.message || "")}">${esc(runner.message || "Preparing work")}</div>`;
}

function _flowRowProgressHtml(run) {
    if (!run || !["queued", "claimed", "running"].includes(run.status)) return "";
    const progress = run.progress || {};
    const activeProcess = [...(run.live?.processes || [])].reverse().find(item => item.state === "running" && item.pid !== run.live?.processes?.[0]?.pid);
    const liveMessage = run.live?.stage || activeProcess?.label || null;
    const runners = progress.runners || [];
    const known = Number.isFinite(progress.total) && progress.total > 0;
    const done = known ? Math.max(0, Math.min(progress.total, progress.completed || 0)) : 0;
    const workers = runners.map((runner, index) => `<div class="flow-worker-progress" data-worker-id="${esc(runner.id)}" data-task-id="${esc(runner.task_id || "")}">${_flowWorkerProgressHtml(runner, index)}</div>`).join("");
    return `<div class="flow-progress-heading"><span class="flow-worker-count">${runners.length ? `${runners.length} worker${runners.length === 1 ? "" : "s"}` : run.status === "queued" ? "Queued" : "Starting worker"}</span><span class="flow-progress-count">${known ? `${done} / ${progress.total} steps` : "Preparing steps"}</span></div>
        <div class="flow-worker-list">${workers}</div>
        <div class="flow-progress-summary">${esc(liveMessage || progress.message || "Waiting for a worker")}</div>`;
}

function _flowPatchRowProgress(container, run) {
    const html = _flowRowProgressHtml(run);
    if (!html) { container.hidden = true; return; }
    container.hidden = false;
    if (!container.firstElementChild) { container.innerHTML = html; return; }
    const next = document.createElement("div");
    next.innerHTML = html;
    for (const selector of [".flow-worker-count", ".flow-progress-count", ".flow-progress-summary"]) {
        container.querySelector(selector).textContent = next.querySelector(selector).textContent;
    }
    // Key bars by worker identity. Keep their DOM and animation while their
    // own progress changes, even when another worker finishes or joins.
    const list = container.querySelector(".flow-worker-list");
    const existing = new Map(Array.from(list.children, node => [node.dataset.workerId, node]));
    const wanted = Array.from(next.querySelector(".flow-worker-list").children);
    for (const [index, updated] of wanted.entries()) {
        const old = existing.get(updated.dataset.workerId);
        if (!old) { list.insertBefore(updated, list.children[index] || null); continue; }
        existing.delete(updated.dataset.workerId);
        if (list.children[index] !== old) list.insertBefore(old, list.children[index] || null);
        old.dataset.taskId = updated.dataset.taskId;
        for (const selector of [".flow-worker-assignment", ".flow-progress-message"]) {
            old.querySelector(selector).textContent = updated.querySelector(selector).textContent;
            old.querySelector(selector).title = updated.querySelector(selector).title;
        }
        const track = old.querySelector(".flow-progress-track"), fresh = updated.querySelector(".flow-progress-track");
        for (const attr of ["class", "aria-valuemax", "aria-valuenow", "aria-valuetext"]) {
            if (fresh.hasAttribute(attr)) track.setAttribute(attr, fresh.getAttribute(attr)); else track.removeAttribute(attr);
        }
        if (track.children.length !== fresh.children.length) track.innerHTML = fresh.innerHTML;
        else Array.from(track.children).forEach((phase, i) => {
            phase.style.flex = fresh.children[i].style.flex;
            phase.title = fresh.children[i].title;
            phase.firstElementChild.style.width = fresh.children[i].firstElementChild.style.width;
        });
    }
    for (const node of existing.values()) node.remove();
}

/** The folder a report sits in, and its own name, from the discovery path.
 *  GSCM catalogues hundreds of bookmarks under Public > MDM > Channel Site >
 *  ..., so a flat list of full paths is unreadable. */
function _flowReportGroup(report) {
    const path = report.automation?.category_path || [];
    if (path.length > 1) {
        return { folder: path.slice(0, -1).join(" › "), leaf: path[path.length - 1] };
    }
    return { folder: "", leaf: report.name };
}

function _flowReportOptions(catalog, siteId, selected) {
    const reports = catalog.reports.filter(report => String(report.site_id) === String(siteId) && report.enabled && !report.stale && report.automation?.kind !== "recorded_route");
    if (!reports.length) return '<option value="">Add or discover a report for this website first</option>';
    const groups = new Map();
    for (const report of reports) {
        const { folder, leaf } = _flowReportGroup(report);
        if (!groups.has(folder)) groups.set(folder, []);
        groups.get(folder).push({ report, leaf });
    }
    const option = ({ report, leaf }) => `<option value="${report.id}" ${String(report.id) === String(selected) ? "selected" : ""}>${esc(leaf)}</option>`;
    return [...groups.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([folder, items]) => {
            items.sort((a, b) => a.leaf.localeCompare(b.leaf));
            return folder
                ? `<optgroup label="${esc(folder)}">${items.map(option).join("")}</optgroup>`
                : items.map(option).join("");
        }).join("");
}

function _flowFilterControl(definition, value) {
    const id = `flow-filter-${definition.filter_key}`;
    const required = definition.required ? "required" : "";
    if (definition.control_type === "multi_select") {
        const selected = new Set(Array.isArray(value) ? value.map(String) : []);
        return `<select id="${id}" data-flow-filter="${esc(definition.filter_key)}" multiple ${required}>${definition.options.map(option => `<option ${selected.has(String(option)) ? "selected" : ""}>${esc(option)}</option>`).join("")}</select>`;
    }
    if (definition.control_type === "select") {
        return `<select id="${id}" data-flow-filter="${esc(definition.filter_key)}" ${required}><option value="">Choose...</option>${definition.options.map(option => `<option ${String(value ?? "") === String(option) ? "selected" : ""}>${esc(option)}</option>`).join("")}</select>`;
    }
    if (definition.control_type === "week") {
        return `<input id="${id}" type="week" data-flow-filter="${esc(definition.filter_key)}" value="${esc(value || "")}" ${required}>`;
    }
    return `<input id="${id}" type="text" data-flow-filter="${esc(definition.filter_key)}" value="${esc(value || "")}" ${required}>`;
}

function _flowIsoWeekMonday(value) {
    const match = /^(\d{4})-W(\d{2})$/.exec(String(value));
    if (!match) return null;
    const year = Number(match[1]);
    const week = Number(match[2]);
    const january4 = new Date(Date.UTC(year, 0, 4));
    const january4Day = january4.getUTCDay() || 7;
    const monday = new Date(january4);
    monday.setUTCDate(january4.getUTCDate() - january4Day + 1 + ((week - 1) * 7));
    return monday;
}

function _flowIsoWeekValue(date) {
    const thursday = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
    const day = thursday.getUTCDay() || 7;
    thursday.setUTCDate(thursday.getUTCDate() + 4 - day);
    const year = thursday.getUTCFullYear();
    const yearStart = new Date(Date.UTC(year, 0, 1));
    const week = Math.ceil((((thursday - yearStart) / 86400000) + 1) / 7);
    return `${year}-W${String(week).padStart(2, "0")}`;
}

function _flowDiscoveredWeeks(report, selected) {
    const definition = (report?.filters || []).find(filter => filter.control_type === "week" && filter.enabled && !filter.stale);
    const discovered = [...new Set((definition?.options || []).map(option => {
        const raw = String(option).trim();
        return /^\d{6}$/.test(raw) ? `${raw.slice(0, 4)}-W${raw.slice(4)}` : raw;
    }).filter(value => /^\d{4}-W\d{2}$/.test(value)))].sort();
    const weeks = [];
    if (discovered.length) {
        const first = _flowIsoWeekMonday(discovered[0]);
        const last = _flowIsoWeekMonday(discovered[discovered.length - 1]);
        for (const cursor = first; cursor && last && cursor <= last; cursor.setUTCDate(cursor.getUTCDate() + 7)) {
            weeks.push(_flowIsoWeekValue(cursor));
        }
    }
    if (selected && !weeks.includes(selected)) weeks.push(selected);
    weeks.sort();
    return weeks.map(value => {
        const [year, week] = value.split("-W");
        return `<option value="${esc(value)}" ${value === selected ? "selected" : ""}>Week ${Number(week)}, ${esc(year)}</option>`;
    }).join("");
}

function _flowExportViewLabels(report) {
    const items = report?.automation?.export_views || [];
    const labels = items.map(item => String(typeof item === "string" ? item : item?.label || "").trim()).filter(Boolean);
    const fallback = String(report?.automation?.report_tab || "").trim();
    if (!labels.length && fallback) labels.push(fallback);
    return [...new Set(labels)];
}

function _flowExportViewsHtml(report, selected = null) {
    const labels = _flowExportViewLabels(report);
    const chosen = new Set(selected?.length ? selected.map(String) : labels);
    return labels.length
        ? labels.map(label => `<label class="flow-check"><input type="checkbox" data-flow-export-view value="${esc(label)}" ${chosen.has(label) ? "checked" : ""}><span>${esc(label)}</span></label>`).join("")
        : '<p class="flow-inline-empty">No export view was discovered. Refresh this report before creating a flow.</p>';
}

function _flowDownloadLinkLabels(report) {
    return [...new Set((report?.automation?.download_links || [])
        .map(link => String(link?.label || "").trim()).filter(Boolean))];
}

function _flowDownloadLinksHtml(report, selected = null) {
    const labels = _flowDownloadLinkLabels(report);
    const chosen = new Set(selected?.length ? selected.map(String) : labels);
    return labels.length
        ? labels.map(label => `<label class="flow-check"><input type="checkbox" data-flow-download-link value="${esc(label)}" ${chosen.has(label) ? "checked" : ""}><span>${esc(label)}</span></label>`).join("")
        : '<p class="flow-inline-empty">No download links were discovered. Scan this report first.</p>';
}

function _flowSyncExportSections(report, selected = {}) {
    const dashboard = _flowDownloadLinkLabels(report).length > 0 && _flowExportViewLabels(report).length === 0;
    const exportViews = $("#flow-export-views");
    const downloadLinks = $("#flow-download-links");
    if (exportViews) exportViews.innerHTML = _flowExportViewsHtml(report, selected.export_views);
    if (downloadLinks) downloadLinks.innerHTML = _flowDownloadLinksHtml(report, selected.download_links);
    const exportSection = $("#flow-export-views-section");
    const downloadSection = $("#flow-download-links-section");
    if (exportSection) exportSection.hidden = dashboard;
    if (downloadSection) downloadSection.hidden = !dashboard;
}

function _flowAsapCapabilityState(report, selectedViews, downloadType) {
    const views = report?.automation?.asap_export_capabilities?.views || {};
    const keys = selectedViews?.length ? selectedViews : ["__default__"];
    const records = keys.map(key => views[key]);
    const known = records.length > 0 && records.every(item => item?.status === "detected");
    if (!known) return { known: false, availableTypes: null, options: {} };
    const availableTypes = records
        .map(item => new Set(item.download_types || []))
        .reduce((common, current) => new Set([...common].filter(value => current.has(value))));
    const options = {};
    for (const key of ["export_report_title", "export_filter_details"]) {
        const observations = records.map(item => item.options_by_type?.[downloadType]?.[key] || {});
        const available = observations.every(item => item.available === true);
        const checked = available && observations.every(item => item.checked === observations[0].checked)
            ? observations[0].checked : null;
        options[key] = { available, checked };
    }
    return { known: true, availableTypes, options };
}

function _flowHasWeekFilter(report) {
    return Boolean((report?.filters || []).find(filter => filter.control_type === "week" && filter.enabled && !filter.stale));
}

function _flowOwnerOptions(people, selectedId) {
    return ['<option value="">No owner - failure alerts disabled</option>']
        .concat(people.map(person => `<option value="${person.id}" ${person.id === selectedId ? "selected" : ""}>${esc(person.name)} (${esc(person.role)})</option>`))
        .join("");
}

function _flowOwnerHelp(owner, assignSqlOwner = true) {
    if (!owner) return 'Choose a person managed in Users. Without an owner, nobody is emailed when this flow fails, SQL insertion uses the shared Metronome SQL account and SQL table ownership is unchanged.';
    const email = owner.email
        ? `Failure alerts are sent to ${esc(owner.email)} through Outlook on the app host.`
        : `${esc(owner.name)} has no email in Users. Add one so failure alerts can be delivered.`;
    if (!owner.sql_username) return `${email} ${esc(owner.name)} has no SQL username in Users, so this Flow cannot insert into SQL until the host PC adds one, and SQL table ownership will not be changed.`;
    const login = owner.sql_password_set === false
        ? `SQL insertion signs in as <code>${esc(owner.sql_username)}</code>, whose password is not saved yet: the host PC must add it in Users before this Flow can insert into SQL.`
        : `SQL insertion signs in as <code>${esc(owner.sql_username)}</code>, ${esc(owner.name)}'s own SQL user.`;
    const ownership = assignSqlOwner
        ? 'With SQL table ownership on, the next successful load also makes this role the owner of an existing target table. Already queued runs keep their saved owner.'
        : 'SQL table ownership is unchanged for this Flow.';
    return `${email} ${login} ${ownership}`;
}

// The host PC picks any owner; everyone else owns the Flows they create.
function _flowOwnerFieldHtml(existing, people) {
    const me = window._currentUser;
    const assign = existing?.sql_assign_owner !== false;
    if (_isHostPc()) {
        const selected = existing?.id ? existing.owner_person_id : (existing?.owner_person_id ?? me?.person_id);
        const owner = people.find(person => person.id === selected);
        return `<label class="flow-span-2"><span>Flow owner</span><select id="flow-owner">${_flowOwnerOptions(people, selected)}</select><small id="flow-owner-help">${_flowOwnerHelp(owner, assign)}</small></label>`;
    }
    const ownerId = existing?.id ? existing.owner_person_id : me?.person_id;
    const owner = people.find(person => person.id === ownerId);
    const name = owner ? `${esc(owner.name)}${ownerId === me?.person_id ? " (you)" : ""}` : "Unassigned";
    const rule = existing?.id ? "Only the host PC can assign this Flow to someone else." : "Flows you create are assigned to you.";
    return `<div class="flow-span-2 flow-owner-fixed"><span>Flow owner</span><strong id="flow-owner-name">${name}</strong><small id="flow-owner-help">${rule} ${_flowOwnerHelp(owner, assign)}</small></div>`;
}

// Someone else's Flow opens view-only: every setting is visible, nothing saves.
function _flowLockBuilder(flow) {
    const form = document.getElementById("flow-builder-form");
    if (!form) return;
    const owner = flow.owner_name;
    const reason = owner
        ? `This Flow belongs to ${esc(owner)}. You can view and run it; only ${esc(owner)} or the host PC can change it.`
        : "This Flow has no owner. Only the host PC can change it or assign it to someone.";
    form.insertAdjacentHTML("afterbegin", `<div class="flow-readonly-banner" id="flow-readonly-banner" role="note"><strong>View only.</strong> ${reason}</div>`);
    form.dataset.readonly = "true";
    form.querySelectorAll("input, select, textarea").forEach(element => { element.disabled = true; });
    form.querySelectorAll('button[type="submit"]').forEach(button => button.remove());
    form.querySelectorAll("button").forEach(button => {
        if (button.id === "flow-builder-cancel" || button.matches(".flow-step-toggle, .flow-step-next")) return;
        button.disabled = true;
    });
    const cancel = form.querySelector("#flow-builder-cancel");
    if (cancel) cancel.textContent = "Back to Flows";
}

function _flowOwnerSummary(owner) {
    if (!owner) return "Disabled · no owner";
    return owner.email ? `${esc(owner.name)} · ${esc(owner.email)}` : `${esc(owner.name)} · no email mapped`;
}

const FLOW_GSCM_ADAPTER = "gscm_portal";

/** GSCM bookmarks carry their own filters, period, and dimensions inside GSCM,
 *  so a GSCM flow is "open the bookmark, export, load" with nothing to
 *  configure here. ASAP is the opposite: every prompt is driven from Metronome. */
function _flowSiteIsGscm(catalog, siteId) {
    const site = catalog.sites.find(item => String(item.id) === String(siteId));
    return site?.adapter === FLOW_GSCM_ADAPTER;
}

function _flowSiteIsAsap(catalog, siteId) {
    return catalog.sites.find(site => String(site.id) === String(siteId))?.adapter === "asap_portal";
}

function _flowViewRefreshHtml(existing) {
    const config = existing?.post_sql_refresh || { mode: "off", views: [] };
    const mode = ["off", "automatic", "manual"].includes(config.mode) ? config.mode : "off";
    const views = Array.isArray(config.views) ? config.views : [];
    return `<fieldset id="flow-view-refresh" class="flow-span-2 flow-view-refresh" data-mode="${mode}" data-views="${esc(JSON.stringify(views))}">
        <legend>Refresh materialized views</legend>
        <p class="flow-dialog-help">After the SQL insertion commits, refresh the PostgreSQL materialized views that read this table. Each view commits on its own; a failed view stops the run and can be retried without inserting again.</p>
        <div class="flow-view-refresh-modes" role="radiogroup" aria-label="Refresh materialized views">
            <label class="flow-check"><input type="radio" name="flow-view-refresh-mode" value="off" ${mode === "off" ? "checked" : ""}><span>Off</span></label>
            <label class="flow-check"><input type="radio" name="flow-view-refresh-mode" value="automatic" ${mode === "automatic" ? "checked" : ""}><span>Automatic <small>Discover every downstream materialized view from the dependency metadata when a run is queued</small></span></label>
            <label class="flow-check"><input type="radio" name="flow-view-refresh-mode" value="manual" ${mode === "manual" ? "checked" : ""}><span>Manual <small>Refresh exactly the views you choose</small></span></label>
        </div>
        <div id="flow-view-refresh-automatic" ${mode === "automatic" ? "" : "hidden"}>
            <p id="flow-view-refresh-auto-status" class="flow-view-refresh-status" role="status"></p>
            <ol id="flow-view-refresh-auto-list" class="flow-view-refresh-list" aria-label="Discovered materialized views, upstream first"></ol>
            <div class="flow-view-refresh-actions"><button type="button" class="btn-sm btn-outline" id="flow-view-refresh-preview">Preview discovered views</button><button type="button" class="btn-sm btn-outline" id="flow-view-refresh-metadata" hidden>Refresh metadata</button><button type="button" class="btn-sm btn-outline" id="flow-view-refresh-use-manual" hidden>Use Manual</button></div>
        </div>
        <div id="flow-view-refresh-manual" ${mode === "manual" ? "" : "hidden"}>
            <ol id="flow-view-refresh-manual-list" class="flow-view-refresh-list" aria-label="Selected materialized views, upstream first"></ol>
            <div class="flow-view-refresh-actions">
                <input type="search" id="flow-view-refresh-search" placeholder="Search materialized views in the catalog" aria-label="Search materialized views in the catalog">
                <button type="button" class="btn-sm btn-outline" id="flow-view-refresh-add-manual" aria-expanded="false">Add view manually</button>
                <button type="button" class="btn-sm btn-outline" id="flow-view-refresh-verify">Verify selection</button>
            </div>
            <div id="flow-view-refresh-results" class="flow-view-refresh-results" hidden aria-label="Catalog matches"></div>
            <div id="flow-view-refresh-manual-form" class="flow-view-refresh-form" hidden>
                <label><span>Database</span><input id="flow-view-refresh-db" maxlength="63"></label>
                <label><span>Schema</span><input id="flow-view-refresh-schema" maxlength="63"></label>
                <label><span>View name</span><input id="flow-view-refresh-name" maxlength="63"></label>
                <button type="button" class="btn-sm" id="flow-view-refresh-add">Add view</button>
            </div>
            <p id="flow-view-refresh-manual-status" class="flow-view-refresh-status" role="status"></p>
        </div>
    </fieldset>`;
}

function _flowBindViewRefresh() {
    const fieldset = $("#flow-view-refresh");
    if (!fieldset) return;
    const read = () => { try { return JSON.parse(fieldset.dataset.views || "[]"); } catch (_) { return []; } };
    const write = views => { fieldset.dataset.views = JSON.stringify(views); };
    const target = () => ({ database: $("#flow-sql-database")?.value || "", schema: $("#flow-sql-schema")?.value || "", table: ($("#flow-sql-table")?.value || "").trim() });
    const key = view => `${view.database}|${view.schema}|${view.name}`;
    const label = view => `${view.database}.${view.schema}.${view.name}`;
    const autoStatus = $("#flow-view-refresh-auto-status"), autoList = $("#flow-view-refresh-auto-list");
    const manualStatus = $("#flow-view-refresh-manual-status"), manualList = $("#flow-view-refresh-manual-list");
    const metadataButton = $("#flow-view-refresh-metadata"), manualButton = $("#flow-view-refresh-use-manual");
    let previewSerial = 0, verified = null, catalogSerial = 0;
    const showMode = () => {
        const mode = fieldset.querySelector('input[name="flow-view-refresh-mode"]:checked')?.value || "off";
        fieldset.dataset.mode = mode;
        $("#flow-view-refresh-automatic").hidden = mode !== "automatic";
        $("#flow-view-refresh-manual").hidden = mode !== "manual";
        if (mode === "automatic" && !autoList.children.length) preview();
        if (mode === "manual") renderManual();
    };
    const renderList = (list, views, extra) => {
        list.innerHTML = views.map((view, index) => `<li><span class="flow-view-refresh-order">${index + 1}</span><code>${esc(label(view))}</code>${extra ? extra(view, index) : ""}</li>`).join("");
    };
    const preview = async () => {
        const current = target();
        const requestId = ++previewSerial;
        metadataButton.hidden = manualButton.hidden = true;
        if (!current.database || !current.schema || !current.table) {
            autoList.innerHTML = "";
            autoStatus.textContent = "Choose the SQL database, schema and table first; discovery starts from that exact table.";
            autoStatus.dataset.state = "blocked";
            return;
        }
        autoStatus.textContent = `Discovering views downstream of ${label({ ...current, name: current.table })}…`;
        autoStatus.dataset.state = "loading";
        try {
            const result = await apiPostJson("/api/flows/view-refresh/discover", current);
            if (requestId !== previewSerial) return;
            const when = result.metadata_at ? ` Metadata verified ${timeAgo(result.metadata_at)}.` : "";
            if (result.status === "ok") {
                renderList(autoList, result.views);
                autoStatus.textContent = (result.views.length
                    ? `${result.views.length} materialized view(s) will refresh in this order after SQL insertion, recalculated from current metadata each time a run is queued.${when}`
                    : `Verified: no materialized view reads this table.${when}`)
                    + (result.warnings?.length ? " " + result.warnings.join(" ") : "");
                autoStatus.dataset.state = result.stale ? "warning" : "ok";
                metadataButton.hidden = !result.stale;
            } else {
                autoList.innerHTML = "";
                autoStatus.textContent = (result.blockers || []).join(" ") + when;
                autoStatus.dataset.state = "blocked";
                metadataButton.hidden = !["missing", "incomplete", "stale"].includes(result.status);
                manualButton.hidden = result.status === "unconfigured";
            }
        } catch (err) {
            if (requestId !== previewSerial) return;
            autoList.innerHTML = "";
            autoStatus.textContent = "Discovery failed: " + err.message;
            autoStatus.dataset.state = "blocked";
        }
    };
    const invalidate = () => {
        if (fieldset.dataset.mode === "automatic") {
            autoList.innerHTML = "";
            autoStatus.textContent = "The SQL destination changed; preview the discovered views again.";
            autoStatus.dataset.state = "warning";
            metadataButton.hidden = manualButton.hidden = true;
        }
    };
    const renderManual = () => {
        const views = read();
        renderList(manualList, views, (view, index) => `${verified && verified[key(view)] === true ? '<span class="badge badge-green">verified</span>' : verified && verified[key(view)] === false ? '<span class="badge badge-red">check</span>' : ""}<button type="button" class="btn-xs btn-outline" data-remove-view="${index}" aria-label="Remove ${esc(label(view))}">Remove</button>`);
        if (!views.length) manualList.innerHTML = '<li class="flow-view-refresh-empty">No views selected yet. Search the catalog or add a view manually.</li>';
        manualList.querySelectorAll("[data-remove-view]").forEach(button => button.onclick = () => { const next = read(); next.splice(Number(button.dataset.removeView), 1); write(next); verified = null; manualStatus.textContent = next.length ? "Selection changed; verify it before saving." : ""; manualStatus.dataset.state = "warning"; renderManual(); });
    };
    const add = view => {
        const next = read();
        if (next.some(item => key(item) === key(view))) { manualStatus.textContent = `${label(view)} is already selected.`; manualStatus.dataset.state = "warning"; return; }
        next.push(view); write(next); verified = null;
        manualStatus.textContent = `Added ${label(view)}. Verify the selection to confirm it exists and can be refreshed.`;
        manualStatus.dataset.state = "warning";
        renderManual();
    };
    const search = async () => {
        const q = $("#flow-view-refresh-search").value.trim();
        const results = $("#flow-view-refresh-results");
        const requestId = ++catalogSerial;
        if (!q) { results.hidden = true; results.innerHTML = ""; return; }
        try {
            const result = await api(`/api/flows/view-refresh/catalog?q=${encodeURIComponent(q)}`);
            if (requestId !== catalogSerial) return;
            results.hidden = false;
            results.innerHTML = result.views.length
                ? result.views.slice(0, 25).map(view => `<button type="button" class="flow-view-refresh-result" data-view="${esc(JSON.stringify({ database: view.database, schema: view.schema, name: view.name }))}"><code>${esc(label(view))}</code><small>${esc(view.source_name || "")}</small></button>`).join("")
                : `<p class="flow-inline-empty">No catalog materialized view matches &ldquo;${esc(q)}&rdquo;. Use Add view manually for a view the scanner has not seen.</p>`;
            results.querySelectorAll("[data-view]").forEach(button => button.onclick = () => add(JSON.parse(button.dataset.view)));
        } catch (err) {
            if (requestId !== catalogSerial) return;
            results.hidden = false; results.innerHTML = `<p class="flow-inline-empty">Catalog search failed: ${esc(err.message)}</p>`;
        }
    };
    const verify = async () => {
        const views = read();
        const button = $("#flow-view-refresh-verify");
        if (!views.length) { manualStatus.textContent = "Add at least one materialized view first."; manualStatus.dataset.state = "blocked"; return; }
        button.disabled = true; manualStatus.textContent = "Checking the views against PostgreSQL…"; manualStatus.dataset.state = "loading";
        try {
            const result = await apiPostJson("/api/flows/view-refresh/verify", { views });
            verified = {};
            for (const item of result.views) verified[key(item)] = Boolean(item.verified);
            write(result.views.map(item => ({ database: item.database, schema: item.schema, name: item.name })));
            renderManual();
            const problems = [...(result.blockers || []), ...(result.warnings || [])];
            manualStatus.textContent = result.status === "ok"
                ? `${result.views.length} view(s) verified and ordered upstream first.${result.warnings?.length ? " " + result.warnings.join(" ") : ""}`
                : problems.join(" ");
            manualStatus.dataset.state = result.status === "ok" ? (result.warnings?.length ? "warning" : "ok") : "blocked";
        } catch (err) {
            manualStatus.textContent = "Verification failed: " + err.message; manualStatus.dataset.state = "blocked";
        } finally { button.disabled = false; }
    };
    fieldset.querySelectorAll('input[name="flow-view-refresh-mode"]').forEach(radio => radio.addEventListener("change", showMode));
    $("#flow-view-refresh-preview").onclick = preview;
    manualButton.onclick = () => { fieldset.querySelector('input[name="flow-view-refresh-mode"][value="manual"]').checked = true; showMode(); };
    metadataButton.onclick = async () => {
        metadataButton.disabled = true;
        try { await apiPost("/api/scanner/jobs/postgres-lineage"); autoStatus.textContent = "PostgreSQL lineage recheck queued. Preview again when the scanner finishes."; autoStatus.dataset.state = "loading"; }
        catch (err) { autoStatus.textContent = "Metadata refresh not queued: " + err.message; autoStatus.dataset.state = "blocked"; }
        finally { metadataButton.disabled = false; }
    };
    $("#flow-view-refresh-add-manual").onclick = event => { const form = $("#flow-view-refresh-manual-form"); form.hidden = !form.hidden; event.currentTarget.setAttribute("aria-expanded", String(!form.hidden)); if (!form.hidden) { $("#flow-view-refresh-db").value ||= $("#flow-sql-database")?.value || ""; $("#flow-view-refresh-schema").value ||= $("#flow-sql-schema")?.value || ""; $("#flow-view-refresh-name").focus(); } };
    $("#flow-view-refresh-add").onclick = () => {
        const view = { database: $("#flow-view-refresh-db").value.trim(), schema: $("#flow-view-refresh-schema").value.trim(), name: $("#flow-view-refresh-name").value.trim() };
        if (!view.database || !view.schema || !view.name) { manualStatus.textContent = "Enter the database, schema and view name."; manualStatus.dataset.state = "blocked"; return; }
        add(view); $("#flow-view-refresh-name").value = "";
    };
    let searchTimer;
    $("#flow-view-refresh-search").addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(search, 200); });
    $("#flow-view-refresh-verify").onclick = verify;
    for (const id of ["flow-sql-database", "flow-sql-schema", "flow-sql-table"]) $(`#${id}`)?.addEventListener("change", invalidate);
    showMode();
}

function _flowSqlOwnerHtml(existing) {
    return `<label class="flow-check flow-span-2 flow-sql-owner-check"><input id="flow-sql-assign-owner" type="checkbox" ${existing?.sql_assign_owner === false ? "" : "checked"}><span class="flow-sql-owner-copy"><span>Set SQL table owner from Flow owner</span><small>SQL insertion always signs in as the Flow owner's SQL user, so a new table belongs to them. This also hands an existing target table to that role. Turn off to leave existing tables with their current owner.</small></span></label>`;
}

function _flowSqlLinkHtml(existing) {
    if (!existing?.sql_handoff_enabled) return "";
    const effectiveSourceId = existing.sql_target_effective_source_id ?? existing.sql_target_source_id;
    if (existing.sql_target_link_status === "confirmed") {
        return `<div class="flow-span-2 flow-dialog-help pipeline-ready">Exact pipeline link confirmed for source #${esc(effectiveSourceId)}.</div>`;
    }
    const candidates = existing.sql_target_exact_candidates || [];
    if (candidates.length) {
        return `<label class="flow-span-2"><span>Confirm exact pipeline source</span><select id="flow-sql-target-source"><option value="">Choose the exact source...</option>${candidates.map(item => `<option value="${item.id}">${esc(item.name)} · source #${item.id}</option>`).join("")}</select><small>Required because more than one structured source identity matches this SQL target.</small></label>`;
    }
    const legacy = existing.sql_target_legacy_suggestions || [];
    return `<div class="flow-span-2 flow-dialog-help pipeline-warning">Pipeline link unresolved. Run a full TMDL and PostgreSQL dependency scan, then reopen this Flow.${legacy.length ? ` Legacy display-name suggestion: ${legacy.map(item => esc(item.name)).join(", ")}. Suggestions are not executable.` : ""}</div>`;
}

function _flowDestinationHtml(existing) {
    const folder = existing?.folder_relative || existing?.flow_folder;
    const path = folder && (existing?.source_type === 'file' ? folder : `${folder}/Downloads`);
    return `<div id="flow-destination" class="flow-span-2"><span>Output folder</span><div>${path ? esc(path) : "Created automatically in the source’s module"} ${existing?.id ? `<button type="button" class="btn-secondary flow-open-folder" data-id="${existing.id}">Open folder</button>` : ""}</div></div>`;
}

function _flowSyncParallelism() {
    const control = $('#flow-download-parallelism');
    if (!control) return;
    const headed = $('#flow-browser-mode')?.value === 'headed';
    control.disabled = false;
    const help = $('#flow-download-parallelism-help');
    if (help) help.textContent = [
        headed ? 'Uses visible slots configured in System > Settings > Flow workers. Each window has its own browser profile; complete sign-in in each window if prompted.' : '',

        !headed ? 'Uses available background slots configured in System > Settings > Flow workers.' : '',
        'SQL and transformations wait for the full bundle.',
    ].filter(Boolean).join(' ');
}

function _flowEmailHtml(existing) {
    const config = existing?.email_delivery || { enabled: false, recipients: [], subject: null };
    return `<label class="flow-check flow-span-2"><input id="flow-email-enabled" type="checkbox" ${config.enabled ? "checked" : ""}><span>Email the final file when the run completes</span></label>
                        <div id="flow-email-fields" class="flow-form-grid flow-span-2">
                            <label class="flow-span-2"><span>Recipients</span><input id="flow-email-recipients" maxlength="2000" value="${esc((config.recipients || []).join("; "))}" placeholder="name@example.com; team@example.com"><small>Sends the file SQL insertion receives (the normalized CSV, or the transformed result) through Outlook on the BI desktop after every successful run, including scheduled runs. Separate addresses with semicolons. Files over the attachment size limit (20 MB unless changed in Settings) are described instead of attached. Nothing is sent when a run fails or finds nothing new.</small></label>
                            <label class="flow-span-2"><span>Subject (optional)</span><input id="flow-email-subject" maxlength="200" value="${esc(config.subject || "")}" placeholder="Metronome flow file: ${esc(existing?.name || "Flow name")} (run #123)"><small>Leave empty to use the default subject with the Flow name and run number.</small></label>
                        </div>`;
}

function _flowExcelHtml(existing) {
    const config = existing?.excel_worksheets;
    const evidence = existing?._excel_evidence;
    return `<fieldset id="flow-excel-worksheets" class="flow-excel-worksheets flow-span-2">
        <legend>Excel worksheets</legend>
        <p class="flow-excel-help">By default, one workbook must contain exactly one worksheet. A workbook with more than one sheet stops the flow before SQL insertion.</p>
        <label class="flow-check"><input id="flow-excel-enabled" type="checkbox" ${config ? "checked" : ""}><span>Choose how to load Excel worksheets</span></label>
        <div id="flow-excel-fields" ${config ? "" : "hidden"}>
            <fieldset class="flow-excel-modes"><legend>How should these sheets be loaded?</legend>
                <label class="flow-check"><input type="radio" name="flow-excel-mode" value="append" ${config?.mode !== "single" ? "checked" : ""}><span>Append named worksheets<small>Load all rows from the chosen sheets in the order listed. Columns must match.</small></span></label>
                <label class="flow-check"><input type="radio" name="flow-excel-mode" value="single" ${config?.mode === "single" ? "checked" : ""}><span>Load one named worksheet<small>Load only the sheet you name.</small></span></label>
            </fieldset>
            <label for="flow-excel-names">Worksheet names</label>
            <textarea id="flow-excel-names" rows="4" aria-describedby="flow-excel-names-help flow-excel-error" placeholder="North&#10;South">${esc((config?.names || []).join("\n"))}</textarea>
            <p id="flow-excel-names-help" class="flow-excel-help">Enter exact names, one per line. Case and spaces must match the workbook.</p>
            ${evidence ? `<p class="flow-excel-help">Worksheets found in <strong>${esc(evidence.workbook)}</strong>:</p><div class="flow-excel-chips">${(evidence.available_sheets || []).map(name => `<button type="button" class="btn-secondary" data-excel-sheet="${esc(name)}" aria-pressed="false">${esc(name)}</button>`).join("")}</div>` : ""}
            <p id="flow-excel-error" class="flow-excel-error" role="alert"></p>
        </div>
    </fieldset>`;
}

function _flowBindExcel(form) {
    if (!form) return;
    const enabled = form.querySelector('#flow-excel-enabled');
    const names = form.querySelector('#flow-excel-names');
    if (!enabled || !names) return;
    const update = () => {
        const csv = form.dataset.sourceType === 'file' && form.querySelector('#flow-local-file-path')?.value.trim().toLowerCase().endsWith('.csv');
        form.querySelector('#flow-excel-worksheets').hidden = Boolean(csv);
        enabled.disabled = Boolean(csv);
        const active = enabled.checked && !csv;
        form.querySelector('#flow-excel-fields').hidden = !active;
        names.disabled = !active;
        form.querySelectorAll('[name="flow-excel-mode"]').forEach(input => input.disabled = !active);
        const single = form.querySelector('[name="flow-excel-mode"]:checked')?.value === 'single';
        names.rows = single ? 1 : 4;
        names.placeholder = single ? 'North' : 'North\nSouth';
        form.querySelector('#flow-excel-names-help').textContent = single
            ? 'Enter one exact worksheet name. Case and spaces must match the workbook.'
            : 'Enter at least two exact names, one per line, in append order. Case and spaces must match the workbook.';
        form.querySelector('#flow-excel-error').textContent = '';
        names.removeAttribute('aria-invalid');
        const selected = names.value.split(/\r?\n/);
        form.querySelectorAll('[data-excel-sheet]').forEach(button => button.setAttribute('aria-pressed', String(selected.includes(button.dataset.excelSheet))));
    };
    enabled.addEventListener('change', update);
    names.addEventListener('input', update);
    form.querySelectorAll('[name="flow-excel-mode"]').forEach(input => input.addEventListener('change', update));
    form.querySelector('#flow-local-file-path')?.addEventListener('input', update);
    form.querySelectorAll('[data-excel-sheet]').forEach(button => button.addEventListener('click', () => {
        const name = button.dataset.excelSheet;
        const selected = names.value.split(/\r?\n/).filter(item => item.trim().length);
        names.value = form.querySelector('[name="flow-excel-mode"]:checked')?.value === 'single' ? name
            : (selected.includes(name) ? selected.filter(item => item !== name) : [...selected, name]).join('\n');
        names.dispatchEvent(new Event('input', {bubbles: true}));
    }));
    update();
}

function _flowTriggerRowHtml(number, trigger = {}) {
    const type = ["daily", "weekly", "monthly"].includes(trigger.type) ? trigger.type : "daily";
    const days = new Set(trigger.days || []);
    const id = `flow-trigger-${number}`;
    const options = [["daily", "Daily"], ["weekly", "Weekly"], ["monthly", "Monthly"]]
        .map(([value, label]) => `<option value="${value}" ${value === type ? "selected" : ""}>${label}</option>`).join("");
    return `<li class="flow-trigger" data-trigger="${number}"><span class="flow-trigger-name">Trigger ${number}</span><label><span>Schedule</span><select class="flow-trigger-type" id="${id}-type" aria-label="Trigger ${number} schedule">${options}</select></label><label><span>Run time</span><input class="flow-trigger-time" id="${id}-time" type="time" required value="${esc(trigger.time || "08:00")}" aria-label="Trigger ${number} run time"></label><button type="button" class="btn-secondary flow-trigger-remove" aria-label="Remove trigger ${number}">Remove</button><fieldset class="flow-trigger-weekdays" ${type === "weekly" ? "" : "hidden"}><legend>Weekdays</legend>${_FLOW_WEEKDAYS.map(day => `<label><input type="checkbox" value="${day}" ${days.has(day) ? "checked" : ""}> ${day.slice(0, 3)}</label>`).join("")}</fieldset><label class="flow-trigger-day-field" ${type === "monthly" ? "" : "hidden"}><span>Day of month</span><input class="flow-trigger-day" id="${id}-day" type="number" min="1" max="31" ${type === "monthly" ? "required" : ""} value="${esc(trigger.day || 1)}" aria-label="Trigger ${number} day of month"></label></li>`;
}

function _flowTriggersHtml(existing, noOpSources = false) {
    const triggers = existing?.schedule_type === "manual" ? [] : (existing?.additional_triggers || []);
    const help = "Run this Flow at more times, for example to check Outlook for a file several times a day. Trigger 1 is the schedule above; output freshness follows it."
        + (noOpSources ? " A run that finds no new file finishes without changes." : "");
    return `<fieldset id="flow-triggers" class="flow-triggers flow-span-2"><legend>More triggers</legend><ol id="flow-trigger-list" class="flow-trigger-list">${triggers.map((trigger, index) => _flowTriggerRowHtml(index + 2, trigger)).join("")}</ol><div class="flow-triggers-actions"><button type="button" class="btn-secondary" id="flow-trigger-add" ${triggers.length >= _FLOW_MAX_TRIGGERS - 1 ? "disabled" : ""}>Add trigger</button><span id="flow-trigger-limit" class="flow-dialog-help" ${triggers.length >= _FLOW_MAX_TRIGGERS - 1 ? "" : "hidden"}>A Flow can have at most ${_FLOW_MAX_TRIGGERS} triggers.</span></div><p class="flow-dialog-help" id="flow-triggers-help">${help}</p></fieldset>`;
}

/** Copy the previous trigger one hour later, so a new row is ready to adjust. */
function _flowNextTrigger(previous) {
    const [hour, minute] = String(previous?.time || "08:00").split(":").map(Number);
    const total = ((Number.isFinite(hour) ? hour : 8) * 60 + (Number.isFinite(minute) ? minute : 0) + 60) % 1440;
    const time = `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
    const type = ["daily", "weekly", "monthly"].includes(previous?.type) ? previous.type : "daily";
    return {type, time, days: type === "weekly" ? [...(previous.days || [])] : [], day: type === "monthly" ? previous.day : null};
}

function _flowOutlookBuilderHtml(existing = null) {
    const isFile = existing?.source_type === "file" || existing?._source_type === "file";
    const scheduleDays = new Set(existing?.schedule_days || []);
    const sqlCatalog = window._flowsState?.sqlCatalog || { configured: false, targets: [], scan: {} };
    const targets = sqlCatalog.targets || [];
    const sqlDatabases = [...new Set(targets.map(item => item.database))];
    const selectedDatabase = existing?.sql_database || sqlDatabases[0] || "";
    const sqlSchemas = [...new Set(targets.filter(item => item.database === selectedDatabase).map(item => item.schema))];
    const selectedSchema = existing?.sql_schema || sqlSchemas[0] || "";
    const sqlTables = targets.filter(item => item.database === selectedDatabase && item.schema === selectedSchema).map(item => item.table);
    const people = window._flowsState?.people || [];
    return `
        <div class="flow-builder-shell"><div class="flow-builder-main">
            <form id="flow-builder-form" data-id="${existing?.id || ""}" data-source-type="${isFile ? "file" : "outlook"}">
                <div class="flow-form-section">
                    ${isFile ? `
                    <div class="flow-section-head"><h2>From file</h2></div>
                    <div class="flow-form-grid">
                        <label><span>Flow name</span><input id="flow-name" required maxlength="200" value="${esc(existing?.name || "")}" placeholder="Daily file ETL"></label>
                        <label class="flow-span-2"><span>Source file</span><input id="flow-local-file-path" required maxlength="2000" value="${esc(existing?.local_file_path || "")}" placeholder="\\\\server\\share\\folder\\data.xlsx"><small>Enter one absolute local or UNC path ending in .csv, .xls, .xlt, .xlsb, .xlsx, .xlsm, .xltx, or .xltm. Access is determined by the worker service account.</small></label>
                        <div class="flow-span-2 flow-dialog-help">Producing runs keep the original bytes and normalized CSV in the private worker store. Only the newest 3 snapshots are retained; unchanged scheduled checks create no snapshot.</div>
                        ${_flowDestinationHtml(existing)}
                    </div>` : `
                    <div class="flow-section-head"><h2>Outlook source</h2></div>
                    <div class="flow-form-grid">
                        <label><span>Flow name</span><input id="flow-name" required maxlength="200" value="${esc(existing?.name || "")}" placeholder="Daily emailed data"></label>
                        <label><span>Subject contains</span><input id="flow-outlook-subject" required maxlength="500" value="${esc(existing?.outlook_subject_contains || "")}" placeholder="Customer data code"></label>
                        <label><span>Output files</span><select id="flow-output-mode"><option value="run_folders" ${existing?.output_mode !== "direct_replace" ? "selected" : ""}>Separate runs · keep last 3</option><option value="direct_replace" ${existing?.output_mode === "direct_replace" ? "selected" : ""}>Fixed file path · replace previous output</option></select><small id="flow-output-mode-help">${existing?.output_mode === "direct_replace" ? "The attachment is published directly after validation. Outlook keeps the original attachment name, so dated names accumulate and only an identical name is replaced." : "Each producing run keeps the attachment inside its own #id_dd-mm-yyyy folder; only the newest 3 are kept."}</small></label>
                        ${_flowDestinationHtml(existing)}
                    </div>`}
                </div>
                <div class="flow-form-section">
                    <div class="flow-section-head"><h2>Transformation</h2></div>
                    <div class="flow-form-grid">
                        <label class="flow-check flow-span-2"><input id="flow-transform-enabled" type="checkbox" ${existing?.transform_enabled ? "checked" : ""}><span>Transform the normalized CSV before SQL insertion</span></label>
                        ${_flowExcelHtml(existing)}
                        <div id="flow-transform-fields" class="flow-form-grid flow-span-2">
                            <label class="flow-span-2"><span>Transformation script</span><div class="flow-file-control"><input id="flow-transform-script" required value="${esc(existing?.transform_script_path || "")}" placeholder="Absolute worker path to a .py, .ps1, or .exe script"><button type="button" class="btn-secondary" id="flow-transform-browse">Browse...</button><input id="flow-transform-file" type="file" accept=".py,.ps1,.exe" hidden></div><small>The script must create one CSV in script_results. That output becomes the SQL input.</small></label>
                        </div>
                    </div>
                </div>
                <div class="flow-form-section">
                    <div class="flow-section-head"><h2>Ownership and failure alerts</h2></div>
                    <div class="flow-form-grid">${_flowOwnerFieldHtml(existing, people)}</div>
                </div>
                <div class="flow-form-section">
                    <div class="flow-section-head"><h2>Schedule and SQL handoff</h2></div>
                    <div class="flow-form-grid">
                        <label><span>Schedule</span><select id="flow-schedule-type"><option value="manual" ${existing?.schedule_type === "manual" || !existing ? "selected" : ""}>Manual</option><option value="daily" ${existing?.schedule_type === "daily" ? "selected" : ""}>Daily</option><option value="weekly" ${existing?.schedule_type === "weekly" ? "selected" : ""}>Weekly</option><option value="monthly" ${existing?.schedule_type === "monthly" ? "selected" : ""}>Monthly</option></select></label>
                        <label><span>Run time</span><input id="flow-schedule-time" type="time" value="${esc(existing?.schedule_time || "08:00")}"></label>
                        <fieldset class="flow-weekdays flow-span-2"><legend>Weekdays</legend>${_FLOW_WEEKDAYS.map(day => `<label><input type="checkbox" value="${day}" ${scheduleDays.has(day) ? "checked" : ""}> ${day.slice(0, 3)}</label>`).join("")}</fieldset>
                        <label id="flow-schedule-day-field"><span>Day of month</span><input id="flow-schedule-day" type="number" min="1" max="31" value="${esc(existing?.schedule_day || 1)}"><small>Months without that day are skipped.</small></label>
                        ${_flowTriggersHtml(existing, true)}
                        <label class="flow-check flow-span-2"><input id="flow-sql-enabled" type="checkbox" ${existing?.sql_handoff_enabled ? "checked" : ""} ${!sqlCatalog.configured ? "disabled" : ""}><span>Insert the normalized CSV into SQL</span></label>
                        <div id="flow-sql-fields" class="flow-form-grid flow-span-2">
                            <label><span>Write behavior</span><select id="flow-sql-mode"><option value="append" ${existing?.sql_mode !== "replace" ? "selected" : ""}>Append rows</option><option value="replace" ${existing?.sql_mode === "replace" ? "selected" : ""}>Replace all rows</option></select></label>
                            <label class="flow-check flow-span-2"><input id="flow-sql-uppercase" type="checkbox" ${existing?.sql_uppercase ? "checked" : ""}><span>Uppercase all text values</span></label>
                            <label><span>Database</span><select id="flow-sql-database">${sqlDatabases.map(value => `<option ${value === selectedDatabase ? "selected" : ""}>${esc(value)}</option>`).join("")}</select></label>
                            <label><span>Schema</span><select id="flow-sql-schema">${sqlSchemas.map(value => `<option ${value === selectedSchema ? "selected" : ""}>${esc(value)}</option>`).join("")}</select></label>
                            <label><span>Table</span><input id="flow-sql-table" list="flow-sql-table-options" maxlength="63" value="${esc(existing?.sql_table || sqlTables[0] || "")}" placeholder="Existing or new table name"><datalist id="flow-sql-table-options">${sqlTables.map(value => `<option value="${esc(value)}"></option>`).join("")}</datalist><small>New table names are lowercased with spaces converted to underscores automatically; existing tables keep their exact names.</small></label>
                            ${_flowSqlOwnerHtml(existing)}
                            ${_flowSqlLinkHtml(existing)}
                            ${_flowViewRefreshHtml(existing)}
                            <button type="button" class="btn-secondary" id="flow-sql-refresh">Refresh SQL targets</button>
                        </div>
                        ${_flowEmailHtml(existing)}
                    </div>
                </div>
                <div class="flow-form-error" role="alert"></div><div class="flow-builder-actions"><button type="button" class="btn-secondary" id="flow-builder-cancel">Cancel</button><button type="submit" class="btn-primary">${existing?.id ? "Save changes" : "Create flow"}</button></div>
            </form>
        </div></div>`;
}

function _flowPythonValuesList(text) {
    // One value per line, trimmed, blank lines dropped; duplicates stay (the owner may want a repeat).
    return String(text || "").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
}

function _flowPythonRunCountLabel(values) {
    const count = Math.max(1, Array.isArray(values) ? values.length : 0);
    return `${count} run${count === 1 ? "" : "s"}`;
}

function _flowPythonScriptRowHtml(index, value = "", single = false, argumentsValue = "", values = []) {
    const valuesList = Array.isArray(values) ? values.map(item => String(item)) : [];
    return `<li class="flow-python-script"><span class="flow-python-step" aria-hidden="true">${index}.</span><div class="flow-file-control"><input class="flow-python-script-path" id="flow-python-script-${index}" maxlength="2000" required value="${esc(value || "")}" placeholder="C:\\scripts\\fetch_orders.py" aria-label="Script ${index} path"><button type="button" class="btn-secondary flow-python-browse" aria-label="Browse for script ${index}">Browse...</button><button type="button" class="btn-secondary flow-python-remove" aria-label="Remove script ${index}" ${single ? "disabled" : ""}>Remove</button></div><label class="flow-python-row-label flow-python-arguments-label" for="flow-python-arguments-${index}">Arguments <span class="flow-python-row-hint">(optional)</span></label><input class="flow-python-script-arguments" id="flow-python-arguments-${index}" maxlength="2000" value="${esc(argumentsValue || "")}" placeholder="-sheet T" aria-label="Script ${index} arguments"><label class="flow-python-row-label flow-python-values-label" for="flow-python-values-${index}">Values, one per run <span class="flow-python-row-hint">(optional)</span></label><textarea class="flow-python-script-values" id="flow-python-values-${index}" rows="2" placeholder="T&#10;U" aria-label="Script ${index} values">${esc(valuesList.join("\n"))}</textarea><span class="flow-python-values-count" aria-live="polite">${_flowPythonRunCountLabel(valuesList)}</span><p class="flow-dialog-help flow-python-values-help">Paste one value per line; the script runs once per value. The value replaces {value} in Arguments, or is added after them.</p></li>`;
}

function _flowPythonBuilderHtml(existing = null) {
    const scheduleDays = new Set(existing?.schedule_days || []);
    const sqlCatalog = window._flowsState?.sqlCatalog || { configured: false, targets: [], scan: {} };
    const targets = sqlCatalog.targets || [];
    const sqlDatabases = [...new Set(targets.map(item => item.database))];
    const selectedDatabase = existing?.sql_database || sqlDatabases[0] || "";
    const sqlSchemas = [...new Set(targets.filter(item => item.database === selectedDatabase).map(item => item.schema))];
    const selectedSchema = existing?.sql_schema || sqlSchemas[0] || "";
    const sqlTables = targets.filter(item => item.database === selectedDatabase && item.schema === selectedSchema).map(item => item.table);
    const people = window._flowsState?.people || [];
    const scripts = Array.isArray(existing?.python_scripts) && existing.python_scripts.length ? existing.python_scripts : [""];
    const scriptArguments = Array.isArray(existing?.python_script_arguments) ? existing.python_script_arguments : [];
    const scriptValues = Array.isArray(existing?.python_script_values) ? existing.python_script_values : [];
    const runMode = existing?.id ? existing.python_run_mode === "run" : true;
    const sql = Boolean(existing?.sql_handoff_enabled);
    const format = existing?.file_format === "xlsx" ? "xlsx" : "csv";
    const direct = existing?.output_mode === "direct_replace";
    return `
        <div class="flow-builder-shell"><div class="flow-builder-main">
            <form id="flow-builder-form" data-id="${existing?.id || ""}" data-source-type="python">
                <div class="flow-form-section">
                    <div class="flow-section-head"><h2>Python scripts</h2></div>
                    <div class="flow-form-grid">
                        <label><span>Flow name</span><input id="flow-name" required maxlength="200" value="${esc(existing?.name || "")}" placeholder="Daily orders extract"></label>
                        <fieldset class="flow-span-2 flow-python-mode"><legend>What should these scripts do?</legend>
                            <label class="flow-check"><input type="radio" name="flow-python-mode" value="run" ${runMode ? "checked" : ""}><span>Just run the scripts</span></label>
                            <label class="flow-check"><input type="radio" name="flow-python-mode" value="outputs" ${runMode ? "" : "checked"}><span>Produce a file or SQL table</span></label>
                        </fieldset>
                        <div class="flow-span-2 flow-python-scripts-field">
                            <span>Scripts, in run order</span>
                            <ol id="flow-python-scripts" class="flow-python-scripts">${scripts.map((path, index) => _flowPythonScriptRowHtml(index + 1, path, scripts.length === 1, scriptArguments[index] || "", scriptValues[index] || [])).join("")}</ol>
                            <input id="flow-python-file" type="file" accept=".py" hidden>
                            <div class="flow-python-scripts-actions"><button type="button" class="btn-secondary" id="flow-python-add">Add another script</button></div>
                            <p id="flow-python-script-help" class="flow-dialog-help"></p>
                        </div>
                        <div id="flow-python-run-options" class="flow-form-grid flow-span-2" ${runMode ? "" : "hidden"}>
                            <label class="flow-span-2"><span>Python to use (optional)</span><input id="flow-python-interpreter" maxlength="2000" value="${esc(existing?.python_interpreter || "")}" placeholder="Leave blank to use the computer's Python"><small>Set a full path to python.exe for a virtual environment, or leave blank for the computer's py launcher.</small></label>
                            <label><span>Stop a script after (minutes)</span><input id="flow-python-timeout" type="number" min="1" max="1440" value="${esc(existing?.python_timeout_minutes || 60)}"></label>
                            <div class="flow-span-2"><button type="button" class="btn-secondary" id="flow-python-inspect">Check script and Python</button><p id="flow-python-inspect-result" class="flow-dialog-help" role="status"></p></div>
                            <p class="flow-dialog-help flow-span-2">A run ends when the script and everything it started have finished, or at its time limit. Stop ends the script tree while the worker remains available. The BI desktop account must be signed in; a locked or disconnected session is fine.</p>
                        </div>
                    </div>
                </div>
                <div class="flow-form-section" id="flow-python-output-section" ${runMode ? "hidden" : ""}>
                    <div class="flow-section-head"><h2>Output</h2></div>
                    <div class="flow-form-grid">
                        <fieldset id="flow-python-output" class="flow-span-2 flow-python-output">
                            <legend>Where the final file goes</legend>
                            <label class="flow-check"><input type="radio" name="flow-python-output" id="flow-python-output-file" value="file" ${sql ? "" : "checked"}><span>Final file · Excel or CSV</span></label>
                            <label class="flow-check ${sqlCatalog.configured ? "" : "disabled"}"><input type="radio" name="flow-python-output" id="flow-python-output-sql" value="sql" ${sql ? "checked" : ""} ${sqlCatalog.configured ? "" : "disabled"}><span>SQL table · the final CSV is inserted into PostgreSQL</span></label>
                            ${sqlCatalog.configured ? "" : `<p id="flow-python-sql-note" class="flow-dialog-help">SQL insertion needs DG_UPLOAD_PGUSER and DG_UPLOAD_PGPASSWORD in the project .env beside governance.db. Fill them in, then restart Metronome.</p>`}
                        </fieldset>
                        <div id="flow-python-file-fields" class="flow-form-grid flow-span-2" ${sql ? "hidden" : ""}>
                            <label><span>File type</span><select id="flow-file-format"><option value="csv" ${format === "csv" ? "selected" : ""}>CSV</option><option value="xlsx" ${format === "xlsx" ? "selected" : ""}>Excel workbook (.xlsx)</option></select></label>
                            <label><span>Filename template</span><input id="flow-filename" maxlength="200" value="${esc(existing?.filename_template || `{flow}.${format}`)}"><small>Tokens: {flow}, {date}, {index}, {value}. Several values in the last script need {value} or {index}. The extension follows the file type.</small></label>
                            <label><span>Output files</span><select id="flow-output-mode"><option value="run_folders" ${direct ? "" : "selected"}>Separate runs · keep last 3</option><option value="direct_replace" ${direct ? "selected" : ""}>Fixed file path · replace previous output</option></select><small id="flow-output-mode-help">${direct ? "Use this file path in Power BI or Excel. Each successful run replaces the previous file." : "Each run has a separate folder. The last 3 runs are kept."}</small></label>
                            ${_flowDestinationHtml(existing)}
                        </div>
                        <div id="flow-python-sql-fields" class="flow-form-grid flow-span-2" ${sql ? "" : "hidden"}>
                            <input id="flow-sql-enabled" type="checkbox" hidden tabindex="-1" aria-hidden="true" ${sql ? "checked" : ""}>
                            <div id="flow-sql-fields" class="flow-form-grid flow-span-2">
                                <label><span>Write behavior</span><select id="flow-sql-mode"><option value="append" ${existing?.sql_mode !== "replace" ? "selected" : ""}>Append rows</option><option value="replace" ${existing?.sql_mode === "replace" ? "selected" : ""}>Replace all rows</option></select></label>
                                <label class="flow-check flow-span-2"><input id="flow-sql-uppercase" type="checkbox" ${existing?.sql_uppercase ? "checked" : ""}><span>Uppercase all text values</span></label>
                                <label><span>Database</span><select id="flow-sql-database">${sqlDatabases.map(value => `<option ${value === selectedDatabase ? "selected" : ""}>${esc(value)}</option>`).join("")}</select></label>
                                <label><span>Schema</span><select id="flow-sql-schema">${sqlSchemas.map(value => `<option ${value === selectedSchema ? "selected" : ""}>${esc(value)}</option>`).join("")}</select></label>
                                <label><span>Table</span><input id="flow-sql-table" list="flow-sql-table-options" maxlength="63" value="${esc(existing?.sql_table || sqlTables[0] || "")}" placeholder="Existing or new table name"><datalist id="flow-sql-table-options">${sqlTables.map(value => `<option value="${esc(value)}"></option>`).join("")}</datalist><small>New table names are lowercased with spaces converted to underscores automatically; existing tables keep their exact names.</small></label>
                                ${_flowSqlOwnerHtml(existing)}
                                ${_flowSqlLinkHtml(existing)}
                                ${_flowViewRefreshHtml(existing)}
                                <button type="button" class="btn-secondary" id="flow-sql-refresh">Refresh SQL targets</button>
                            </div>
                        </div>
                    </div>
                </div>
                <div class="flow-form-section">
                    <div class="flow-section-head"><h2>Ownership and failure alerts</h2></div>
                    <div class="flow-form-grid">${_flowOwnerFieldHtml(existing, people)}</div>
                </div>
                <div class="flow-form-section">
                    <div class="flow-section-head"><h2>Schedule</h2></div>
                    <div class="flow-form-grid">
                        <label><span>Schedule</span><select id="flow-schedule-type"><option value="manual" ${existing?.schedule_type === "manual" || !existing ? "selected" : ""}>Manual</option><option value="daily" ${existing?.schedule_type === "daily" ? "selected" : ""}>Daily</option><option value="weekly" ${existing?.schedule_type === "weekly" ? "selected" : ""}>Weekly</option><option value="monthly" ${existing?.schedule_type === "monthly" ? "selected" : ""}>Monthly</option></select></label>
                        <label><span>Run time</span><input id="flow-schedule-time" type="time" value="${esc(existing?.schedule_time || "08:00")}"></label>
                        <fieldset class="flow-weekdays flow-span-2"><legend>Weekdays</legend>${_FLOW_WEEKDAYS.map(day => `<label><input type="checkbox" value="${day}" ${scheduleDays.has(day) ? "checked" : ""}> ${day.slice(0, 3)}</label>`).join("")}</fieldset>
                        <label id="flow-schedule-day-field"><span>Day of month</span><input id="flow-schedule-day" type="number" min="1" max="31" value="${esc(existing?.schedule_day || 1)}"><small>Months without that day are skipped.</small></label>
                        ${_flowTriggersHtml(existing)}
                    </div>
                </div>
                <div class="flow-form-section" id="flow-python-email-section" ${runMode ? "hidden" : ""}>
                    <div class="flow-section-head"><h2>Email</h2></div>
                    <div class="flow-form-grid">
                        ${_flowEmailHtml(existing)}
                    </div>
                </div>
                <div class="flow-form-error" role="alert"></div><div class="flow-builder-actions"><button type="button" class="btn-secondary" id="flow-builder-cancel">Cancel</button><button type="submit" class="btn-primary">${existing?.id ? "Save changes" : "Create flow"}</button></div>
            </form>
        </div></div>`;
}

// --- HTML report refresh Flows -------------------------------------------------
// The HTML Reports tab: one line per repository. Each line is a run-only Python
// Flow underneath, so the scheduler, run history, stages and failure alerts are
// the existing ones. Metronome pulls the repository with the owner's GitHub
// token and runs the script it carries; the browser never sends a command line.

async function _flowLoadHtmlSettings() {
    try { return await api("/api/flows/html-reports/settings"); } catch (_) { return null; }
}

// The last part of a repository link, without .git: "…/team/smp_sales_html.git" gives "smp_sales_html".
function _flowHtmlRepositoryName(link) {
    const name = String(link || "").trim().replace(/[?#].*$/, "").replace(/\/+$/, "").split("/").pop() || "";
    const clean = name.replace(/\.git$/i, "");
    return /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(clean) && /^https?:\/\/[^/]+\/.+/i.test(String(link || "").trim()) ? clean : "";
}

function _flowScheduleSectionHtml(existing) {
    const scheduleDays = new Set(existing?.schedule_days || []);
    return `<div class="flow-form-section">
                    <div class="flow-section-head"><h2>Schedule</h2></div>
                    <div class="flow-form-grid">
                        <label><span>Schedule</span><select id="flow-schedule-type"><option value="manual" ${existing?.schedule_type === "manual" || !existing?.schedule_type ? "selected" : ""}>Manual</option><option value="daily" ${existing?.schedule_type === "daily" ? "selected" : ""}>Daily</option><option value="weekly" ${existing?.schedule_type === "weekly" ? "selected" : ""}>Weekly</option><option value="monthly" ${existing?.schedule_type === "monthly" ? "selected" : ""}>Monthly</option></select></label>
                        <label><span>Run time</span><input id="flow-schedule-time" type="time" value="${esc(existing?.schedule_time || "08:00")}"></label>
                        <fieldset class="flow-weekdays flow-span-2"><legend>Weekdays</legend>${_FLOW_WEEKDAYS.map(day => `<label><input type="checkbox" value="${day}" ${scheduleDays.has(day) ? "checked" : ""}> ${day.slice(0, 3)}</label>`).join("")}</fieldset>
                        <label id="flow-schedule-day-field"><span>Day of month</span><input id="flow-schedule-day" type="number" min="1" max="31" value="${esc(existing?.schedule_day || 1)}"><small>Months without that day are skipped.</small></label>
                        ${_flowTriggersHtml(existing)}
                    </div>
                </div>`;
}

const _FLOW_HTML_WHEN = [["manual", "Manual only"], ["daily", "Daily"], ["weekly", "Weekly"], ["view", "After a view refreshes"]];
const _FLOW_HTML_ACTIVE = ["queued", "claimed", "running"];

function _flowHtmlViewKey(view) {
    return view ? [view.database, view.schema, view.name].join("|") : "";
}

function _flowHtmlWhen(flow) {
    // "monthly" is only ever a schedule saved before this tab existed: it is shown and kept, not offered.
    if (["daily", "weekly", "monthly"].includes(flow.schedule_type)) return flow.schedule_type;
    return flow.html_report?.after_view ? "view" : "manual";
}

// "After a view refreshes" was chosen and no view yet: there is nothing to save.
function _flowHtmlNeedsView(flow, pending) {
    return pending?.when === "view" && !pending.view && !flow.html_report?.after_view;
}

// The whole Flow as the server stores it, with the changes made on its line.
function _flowHtmlPayload(flow, changes = {}) {
    const when = changes.when ?? _flowHtmlWhen(flow);
    const scheduled = when === "daily" || when === "weekly" || when === "monthly";
    const report = flow.html_report || {};
    return {
        name: flow.name, enabled: true, source_type: "python", owner_person_id: flow.owner_person_id ?? null,
        html_report: {
            report_key: report.report_key || "", repository_url: report.repository_url || "", site_url: report.site_url || "",
            after_view: when === "view" ? (changes.view ?? report.after_view ?? null) : null,
        },
        schedule_type: scheduled ? when : "manual",
        schedule_time: scheduled ? (changes.time ?? flow.schedule_time ?? "08:00") : null,
        schedule_days: when === "weekly" ? (changes.days ?? (flow.schedule_days?.length ? flow.schedule_days : [_FLOW_WEEKDAYS[0]])) : [],
        schedule_day: when === "monthly" ? (flow.schedule_day || 1) : null,
        // Extra times saved before this tab existed stay until the choice itself changes.
        additional_triggers: scheduled && changes.when === undefined ? (flow.additional_triggers || []) : [],
        python_scripts: [], python_script_arguments: [], python_script_values: [],
        python_run_mode: "run", python_interpreter: null, python_timeout_minutes: flow.python_timeout_minutes || 60,
        file_format: "csv", filename_template: "run-only.csv", output_mode: "run_folders", target_folder: null,
        sql_handoff_enabled: false, email_delivery: {enabled: false, recipients: []},
        post_sql_refresh: {mode: "off", views: []}, transform_enabled: false, transform_script_path: null,
        outlook_subject_contains: null, local_file_path: null, local_file_worksheet: null, excel_worksheets: null,
        site_id: null, report_id: null, export_views: [], download_links: [], selections: {},
        download_mode: "single", period_strategy: "none", window_weeks: null,
        browser_mode: "headless", start_week: null, end_week: null,
        asap_download_type: null, export_report_title: null, export_filter_details: null,
    };
}

// Why this computer cannot add a report now, or "" when it can.
function _flowHtmlAddBlocker(me, people) {
    if (!me?.person_id) return "Choose your name in Metronome first: a report needs an owner.";
    const person = people.find(item => item.id === me.person_id);
    if (!person?.github_token_set) return "Save your GitHub token in Users first. Metronome pulls this report with its owner's token.";
    return "";
}

function _flowHtmlRefreshCell(flow, views, pending, editable) {
    const off = editable ? "" : "disabled";
    const when = pending?.when ?? _flowHtmlWhen(flow);
    const label = `aria-label="${esc(flow.name)}:`;
    const select = `<select class="flow-html-when" data-id="${flow.id}" data-flow-focus="html-when-${flow.id}" ${label} when to refresh" ${off}>${[..._FLOW_HTML_WHEN, ...(when === "monthly" ? [["monthly", `Monthly, day ${flow.schedule_day || 1}`]] : [])].map(([value, text]) => `<option value="${value}" ${value === when ? "selected" : ""}>${text}</option>`).join("")}</select>`;
    const time = `<input type="time" class="flow-html-time" data-id="${flow.id}" data-flow-focus="html-time-${flow.id}" value="${esc(pending?.time || flow.schedule_time || "08:00")}" ${label} run time, Dubai" ${off}>`;
    let extra = "";
    if (when === "daily") extra = `${time}<small>Dubai time</small>`;
    else if (when === "monthly") extra = `${time}<small>Dubai time. Months without that day are skipped.</small>`;
    else if (when === "weekly") {
        const days = new Set(pending?.days?.length ? pending.days : flow.schedule_days?.length ? flow.schedule_days : [_FLOW_WEEKDAYS[0]]);
        extra = `<span class="flow-html-days">${_FLOW_WEEKDAYS.map(day => `<label><input type="checkbox" class="flow-html-day" data-id="${flow.id}" data-flow-focus="html-day-${flow.id}-${day}" value="${day}" ${days.has(day) ? "checked" : ""} ${off}>${day.slice(0, 3)}</label>`).join("")}</span>${time}<small>Dubai time</small>`;
    } else if (when === "view") {
        const saved = flow.html_report?.after_view;
        const savedKey = _flowHtmlNeedsView(flow, pending) ? "" : _flowHtmlViewKey(pending?.view || saved);
        const options = [...views];
        if (saved && !options.some(view => view.key === _flowHtmlViewKey(saved))) options.unshift({...saved, key: _flowHtmlViewKey(saved)});
        const databases = new Set(options.map(view => view.database));
        extra = `<select class="flow-html-view" data-id="${flow.id}" data-flow-focus="html-view-${flow.id}" ${label} materialized view" ${off}><option value="">Choose a view…</option>${options.map(view => `<option value="${esc(view.key)}" ${view.key === savedKey ? "selected" : ""}>${esc(databases.size > 1 ? `${view.database}.${view.schema}.${view.name}` : `${view.schema}.${view.name}`)}</option>`).join("")}</select><small>${options.length ? "Starts when Metronome finishes refreshing this view." : "Metronome knows no materialized views yet. Run the PostgreSQL scan first."}</small>`;
    }
    const more = when === flow.schedule_type ? (flow.additional_triggers || []).length : 0;
    if (more) extra += `<small>Plus ${more} more saved time${more === 1 ? "" : "s"}; choosing another option removes ${more === 1 ? "it" : "them"}.</small>`;
    return `<div class="flow-html-refresh">${select}${extra}</div><small class="flow-html-saved" id="flow-html-saved-${flow.id}" role="status">${pending?.saving ? "Saving…" : ""}</small>`;
}

function _flowHtmlLastHtml(flow, run) {
    if (run && _FLOW_HTML_ACTIVE.includes(run.status)) return `${_flowStatusBadge(run.status)}<small>${esc(run.live?.stage || run.progress?.message || (run.status === "queued" ? "Waiting for a worker" : "Running"))}</small>`;
    if (!flow.last_status || _FLOW_HTML_ACTIVE.includes(flow.last_status)) return `<span class="flow-muted">${flow.last_error ? "" : "Never refreshed"}</span>${flow.last_error ? `<small class="flow-error">${esc(flow.last_error)}</small>` : ""}`;
    return `${_flowStatusBadge(flow.last_status)}<small>${esc(timeAgo(flow.last_run_at))}</small>${flow.last_error ? `<small class="flow-error">${esc(flow.last_error)}</small>` : ""}`;
}

function _flowHtmlRowHtml(flow, context) {
    const report = flow.html_report || {};
    const owner = context.people.find(person => person.id === flow.owner_person_id);
    const editable = _flowCanEdit(flow) && !report.damaged;
    const run = context.active.get(flow.id);
    const ready = !!owner?.github_token_set && !report.damaged;
    const ownerNote = !owner ? '<small class="flow-html-warning">No owner: cannot run</small>'
        : owner.github_token_set ? "<small>GitHub token saved</small>" : '<small class="flow-html-warning">No GitHub token: cannot run</small>';
    const button = (cls, text, extra = "") => `<button type="button" class="btn-sm btn-outline ${cls}" data-id="${flow.id}" data-flow-focus="${cls}-${flow.id}" ${extra}>${text}</button>`;
    return `<tr data-flow-id="${flow.id}">
        <td class="flow-path-cell"><strong>${esc(flow.name)}</strong>${report.repository_url ? `<small><a href="${esc(report.repository_url)}" target="_blank" rel="noopener noreferrer">${esc(report.repository_url)}</a></small>` : '<small class="flow-html-warning">No repository link. Remove this line and add the report again.</small>'}</td>
        <td>${esc(owner?.name || "Unassigned")}${ownerNote}</td>
        <td>${report.damaged ? '<span class="flow-muted">—</span>' : _flowHtmlRefreshCell(flow, context.views, context.pending.get(flow.id), editable)}</td>
        <td class="flow-html-last">${_flowHtmlLastHtml(flow, run)}</td>
        <td class="flow-row-actions">${run ? `<button class="btn-sm btn-outline btn-danger-outline flow-stop" type="button" data-id="${flow.id}" data-flow-focus="flow-stop-${flow.id}">Stop</button>` : button("flow-html-run", "Run", ready ? "" : "disabled")}${button("flow-history", "Run history")}${_flowCanEdit(flow) ? `<button class="btn-sm btn-outline btn-danger-outline flow-delete" type="button" data-id="${flow.id}" data-flow-focus="flow-delete-${flow.id}">Remove</button>` : `<small>Only ${esc(owner?.name || "the host PC")}${owner ? " or the host PC" : ""} can change this line.</small>`}</td>
    </tr>`;
}

function _flowHtmlRowsHtml(state) {
    const runs = state.activity?.active_runs || state.runs || [];
    const context = {
        people: state.people || [], views: state.htmlViews || [], pending: state.htmlPending ||= new Map(),
        active: new Map(runs.filter(run => _FLOW_HTML_ACTIVE.includes(run.status)).map(run => [Number(run.flow_id), run])),
    };
    const seen = new Set();
    const flows = (state.flows || []).filter(flow => flow.html_report && !seen.has(flow.id) && seen.add(flow.id))
        .sort((a, b) => a.name.localeCompare(b.name));
    return flows.map(flow => _flowHtmlRowHtml(flow, context)).join("")
        || '<tr><td colspan="5"><div class="flow-inline-empty">No HTML reports yet. Paste a repository link above to add the first one.</div></td></tr>';
}

// The reports being refreshed right now, from the same activity snapshot the Flows list uses.
function _flowHtmlActiveRuns(state) {
    const reports = new Map((state.flows || []).filter(flow => flow.html_report).map(flow => [flow.id, flow]));
    return (state.activity?.active_runs || state.runs || [])
        .filter(run => _FLOW_HTML_ACTIVE.includes(run.status) && reports.has(Number(run.flow_id)))
        .map(run => ({run, flow: reports.get(Number(run.flow_id))}))
        .sort((a, b) => a.flow.name.localeCompare(b.flow.name));
}

function _flowHtmlLiveItemHtml({run, flow}) {
    return `<div class="flow-html-live-item" data-flow-id="${flow.id}" data-run-id="${run.id}">
            <div class="flow-html-live-name"><strong>${esc(flow.name)}</strong><span class="flow-html-live-status">${_flowStatusBadge(run.status)}</span></div>
            <div class="flow-row-progress">${_flowRowProgressHtml(run)}</div>
            <div class="flow-row-actions"><a class="btn-sm btn-outline" href="/flow-runs/${run.id}" target="_blank" rel="noopener">Live log</a><button class="btn-sm btn-outline btn-danger-outline flow-stop" type="button" data-id="${flow.id}" data-flow-focus="flow-live-stop-${flow.id}">Stop</button></div>
        </div>`;
}

function _flowHtmlLiveHtml(state) {
    const items = _flowHtmlActiveRuns(state);
    const online = state.activity?.workers?.online;
    return `<section id="flow-html-live" class="flow-execution-pane flow-html-live" aria-labelledby="flow-html-live-heading" ${items.length ? "" : "hidden"}>
            <div class="flow-execution-heading"><h2 id="flow-html-live-heading">Reports refreshing now</h2><span id="flow-html-live-count">${items.length} active</span><span id="flow-html-workers">${Number.isFinite(online) ? `${online} online worker${online === 1 ? "" : "s"}` : ""}</span><span id="flow-html-connection" role="status"></span></div>
            <div id="flow-html-live-rows">${items.map(_flowHtmlLiveItemHtml).join("")}</div>
        </section>`;
}

// Update the pane in place so a worker's bar keeps moving; true when the set of runs changed.
function _flowHtmlPatchLive(state) {
    const pane = document.getElementById("flow-html-live"), rows = document.getElementById("flow-html-live-rows");
    if (!pane || !rows) return false;
    const items = _flowHtmlActiveRuns(state);
    const shown = Array.from(rows.children, node => node.dataset.runId).join(",");
    const changed = shown !== items.map(item => String(item.run.id)).join(",");
    if (changed) {
        const focusKey = rows.contains(document.activeElement) ? document.activeElement.dataset.flowFocus : null;
        rows.innerHTML = items.map(_flowHtmlLiveItemHtml).join("");
        if (focusKey) [...rows.querySelectorAll("[data-flow-focus]")].find(node => node.dataset.flowFocus === focusKey)?.focus();
    } else {
        for (const item of items) {
            const node = rows.querySelector(`[data-run-id="${item.run.id}"]`);
            _flowPatchRowProgress(node.querySelector(".flow-row-progress"), item.run);
            const badge = _flowStatusBadge(item.run.status), status = node.querySelector(".flow-html-live-status");
            if (status.innerHTML !== badge) status.innerHTML = badge;
        }
    }
    pane.hidden = !items.length;
    document.getElementById("flow-html-live-count").textContent = `${items.length} active`;
    const online = state.activity?.workers?.online;
    if (Number.isFinite(online)) document.getElementById("flow-html-workers").textContent = `${online} online worker${online === 1 ? "" : "s"}`;
    return changed;
}

function _flowHtmlReportsHtml(state) {
    const script = state.htmlReports?.script_name || "refresh_and_deploy.py";
    const blocker = _flowHtmlAddBlocker(window._currentUser, state.people || []);
    return `${_flowHtmlLiveHtml(state)}<form class="flow-html-add" id="flow-html-add" novalidate>
            <label for="flow-html-add-link">Add a report: paste its repository link</label>
            <div><input id="flow-html-add-link" type="url" maxlength="500" autocomplete="off" placeholder="https://github.example.com/team/report-name"><button type="submit" class="btn-primary">Add report</button></div>
        </form>
        <p class="flow-html-message ${blocker ? "attention" : ""}" id="flow-html-message" role="status">${esc(blocker || "You become the report's owner. Every refresh pulls the repository with the owner's GitHub token.")}</p>
        <div class="flow-table-wrap"><table class="flow-table flow-html-table"><thead><tr><th scope="col">Report</th><th scope="col">Owner</th><th scope="col">Refresh</th><th scope="col">Last refresh</th><th scope="col">Actions</th></tr></thead><tbody id="flow-html-rows">${_flowHtmlRowsHtml(state)}</tbody></table></div>
        <p class="flow-dialog-help flow-html-note">Each refresh: Metronome brings its own copy of the repository up to date, then runs <code>${esc(script)}</code> from its top folder. The script extracts, builds, commits and pushes. The script name is set in ${_isHostPc() ? '<a href="#settings/flows">Settings &gt; Flows &gt; HTML reports</a>' : "Settings &gt; Flows &gt; HTML reports, on the host PC"}.</p>`;
}

function _flowHtmlSay(text, level = "") {
    const message = document.getElementById("flow-html-message");
    if (!message) return;
    message.className = `flow-html-message ${level}`;
    message.textContent = text;
}

// The line whose control must not be replaced under the person: a time being typed, and,
// for a redraw nobody asked for, a dropdown that may be open.
function _flowHtmlHeldRow(unasked) {
    const active = document.activeElement, body = document.getElementById("flow-html-rows");
    if (!active || !body?.contains(active)) return null;
    return active.type === "time" || (unasked && active.tagName === "SELECT") ? active.closest("tr") : null;
}

// Redraw the lines, keeping the control the person is using. `unasked` is a redraw the
// person did not cause (a poll, a save that finished). True when a held line is now out of date.
function _flowHtmlRedraw(savedId = null, unasked = false) {
    const state = window._flowsState, body = document.getElementById("flow-html-rows");
    if (!state || !body) return false;
    const html = _flowHtmlRowsHtml(state);
    const held = _flowHtmlHeldRow(unasked);
    const fresh = held && document.createElement("tbody");
    if (fresh) fresh.innerHTML = html;
    const rows = fresh ? [...fresh.children] : [];
    const index = held ? rows.findIndex(row => row.dataset.flowId === held.dataset.flowId) : -1;
    let stale = false;
    if (index < 0) {
        const focusKey = body.contains(document.activeElement) ? document.activeElement.dataset.flowFocus : null;
        body.innerHTML = html;
        if (focusKey) [...body.querySelectorAll("[data-flow-focus]")].find(item => item.dataset.flowFocus === focusKey)?.focus();
    } else {
        // Every other line is replaced; the held one keeps its controls and gets the cells beside them.
        const twin = rows[index];
        for (const row of [...body.children]) if (row !== held) row.remove();
        rows.slice(0, index).forEach(row => body.insertBefore(row, held));
        rows.slice(index + 1).forEach(row => body.appendChild(row));
        for (const selector of [".flow-html-last", ".flow-row-actions", ".flow-html-saved"]) {
            const from = twin.querySelector(selector), to = held.querySelector(selector);
            if (from && to && to.innerHTML !== from.innerHTML) to.innerHTML = from.innerHTML;
        }
        stale = twin.querySelector(".flow-html-refresh")?.innerHTML !== held.querySelector(".flow-html-refresh")?.innerHTML;
    }
    _bindFlowWorkspace();
    _flowBindHtmlReports();
    const saved = savedId && document.getElementById(`flow-html-saved-${savedId}`);
    if (saved && !state.htmlPending?.get(savedId)?.saving) saved.textContent = "Saved";
    return stale;
}

// Activity every 2 s while a report is refreshing (5 s otherwise), as on the Flows list;
// the lines themselves are reloaded when a run starts or ends.
async function _flowHtmlPoll() {
    const state = window._flowsState;
    clearTimeout(state?.htmlTimer);
    if (!state || state.view !== "html" || !document.getElementById("flow-html-rows")) return;
    // A hidden tab asks for nothing; coming back to it starts the poll again.
    if (document.hidden) return;
    // One request at a time: Run, Stop and the timer can all ask at once.
    if (state.htmlPolling) { state.htmlPollAgain = true; return; }
    state.htmlPolling = true;
    const connection = () => document.getElementById("flow-html-connection");
    try {
        const activity = await api("/api/flows/activity");
        if (state !== window._flowsState || state.view !== "html") return;
        state.activity = activity;
        const signature = JSON.stringify([activity.active_runs.map(run => [run.id, run.status]), activity.latest_runs.map(run => [run.id, run.status])]);
        // Also every 30 s or so: a skipped scheduled refresh changes a line without any run.
        state.htmlTick = (state.htmlTick || 0) + 1;
        let reloaded = false;
        if (signature !== state.htmlSignature || state.htmlTick % 8 === 0) {
            const edits = state.htmlEdits || 0;
            const flows = await api("/api/flows");
            if (state !== window._flowsState || state.view !== "html") return;
            // A list asked for before a save or an added report finished may not hold it: ask again next time.
            if (edits === (state.htmlEdits || 0)) { state.flows = flows; state.htmlSignature = signature; reloaded = true; }
        }
        const rebuilt = _flowHtmlPatchLive(state);
        if (reloaded || (state.htmlStale && !_flowHtmlHeldRow(true))) state.htmlStale = _flowHtmlRedraw(null, true);
        else if (rebuilt) { _bindFlowWorkspace(); _flowBindHtmlReports(); }
        else for (const {run, flow} of _flowHtmlActiveRuns(state)) {
            const cell = document.querySelector(`#flow-html-rows tr[data-flow-id="${flow.id}"] .flow-html-last`);
            const html = _flowHtmlLastHtml(flow, run);
            if (cell && cell.innerHTML !== html) cell.innerHTML = html;
        }
        if (connection()) connection().textContent = "";
    } catch (_) { if (connection()) connection().textContent = "Reconnecting…"; }
    finally { state.htmlPolling = false; }
    if (state !== window._flowsState || state.view !== "html") return;
    const again = state.htmlPollAgain;
    state.htmlPollAgain = false;
    state.htmlTimer = setTimeout(_flowHtmlPoll, again ? 0 : _flowHtmlActiveRuns(state).length ? 2000 : 5000);
}

// A change on a line shows at once and is saved behind it. One save at a time for each
// report: a change made meanwhile is sent when the first one has answered, so answers
// cannot arrive out of order. `delay` waits for a time that is still being typed.
function _flowHtmlSave(flow, changes, delay = 0) {
    const state = window._flowsState;
    const entry = (state.htmlSaves ||= new Map()).get(flow.id) || {timer: null, inFlight: false, delay: 0};
    state.htmlSaves.set(flow.id, entry);
    const {saving: _saving, ...earlier} = state.htmlPending.get(flow.id) || {};
    state.htmlPending.set(flow.id, {...earlier, ...changes, saving: true});
    clearTimeout(entry.timer);
    entry.delay = delay;
    if (entry.inFlight) return;
    if (delay) entry.timer = setTimeout(() => _flowHtmlSend(state, flow.id), delay);
    else _flowHtmlSend(state, flow.id);
}

async function _flowHtmlSend(state, flowId) {
    const entry = state.htmlSaves.get(flowId), sent = state.htmlPending.get(flowId);
    const flow = state.flows.find(item => item.id === flowId);
    if (!entry || !sent || !flow || entry.inFlight || _flowHtmlNeedsView(flow, sent)) return;
    const {saving: _saving, ...changes} = sent;
    entry.inFlight = true;
    let saved = null, failure = null;
    try { saved = await apiPut(`/api/flows/${flowId}`, _flowHtmlPayload(flow, changes)); }
    catch (err) { failure = err; }
    entry.inFlight = false;
    state.htmlEdits = (state.htmlEdits || 0) + 1;
    // The poll may have replaced the list while the save was on its way.
    const current = state.flows.find(item => item.id === flowId);
    if (saved && current) Object.assign(current, saved);
    const latest = state.htmlPending.get(flowId);
    if (failure) {
        clearTimeout(entry.timer);
        state.htmlPending.delete(flowId);
        if (state !== window._flowsState) return;
        _flowHtmlSay(`${flow.name} not saved: ${failure.message}`, "failure");
        _flowHtmlRedraw();
        return;
    }
    if (latest && latest !== sent) {
        // Changed again meanwhile: save that too, unless it waits for a view to be chosen.
        if (_flowHtmlNeedsView(current || flow, latest)) return;
        clearTimeout(entry.timer);
        entry.timer = setTimeout(() => _flowHtmlSend(state, flowId), entry.delay);
        return;
    }
    state.htmlPending.delete(flowId);
    if (state !== window._flowsState) return;
    if (_flowHtmlRedraw(flowId, true)) state.htmlStale = true;
}

async function _flowOpenHtmlReports() {
    const state = window._flowsState;
    const [settings, catalog] = await Promise.all([
        _flowLoadHtmlSettings(), api("/api/flows/view-refresh/catalog").catch(() => ({views: []})),
    ]);
    if (state !== window._flowsState || state.view !== "html") return;
    state.htmlReports = settings; state.htmlViews = catalog.views || [];
    document.getElementById("flow-workspace").innerHTML = _flowHtmlReportsHtml(state);
    _bindFlowWorkspace();
    _flowBindHtmlReports();
    _flowHtmlPoll();
}

function _flowBindHtmlReports() {
    const state = window._flowsState, body = document.getElementById("flow-html-rows");
    if (!state || !body) return;
    const flowOf = element => state.flows.find(flow => flow.id === Number(element.dataset.id));
    document.getElementById("flow-html-add").onsubmit = async event => {
        event.preventDefault();
        const input = document.getElementById("flow-html-add-link"), submit = event.currentTarget.querySelector("button");
        const link = input.value.trim().replace(/\.git$/i, ""), name = _flowHtmlRepositoryName(link);
        const blocker = _flowHtmlAddBlocker(window._currentUser, state.people || []);
        if (blocker) return _flowHtmlSay(blocker, "failure");
        if (!name || !/^https?:\/\/[^/@]+\/[^/]+\/[^/]+/i.test(link)) { input.focus(); return _flowHtmlSay("Paste the repository's https link, such as https://github.example.com/team/report-name.", "failure"); }
        if (state.flows.some(flow => flow.html_report?.report_key?.toLowerCase() === name.toLowerCase())) return _flowHtmlSay(`${name} is already in the list.`, "failure");
        submit.disabled = true;
        _flowHtmlSay(`Adding ${name}…`);
        try {
            const flow = await apiPostJson("/api/flows", _flowHtmlPayload({
                name, owner_person_id: window._currentUser.person_id, html_report: {report_key: name, repository_url: link},
            }));
            // The poll may already have brought this report in while the answer was on its way.
            state.htmlEdits = (state.htmlEdits || 0) + 1;
            state.flows = [...state.flows.filter(item => item.id !== flow.id), flow];
            input.value = "";
            _flowHtmlRedraw();
            _flowHtmlSay(`${name} added with you as its owner. Press Run to refresh it now, or choose when it refreshes.`, "success");
        } catch (err) { _flowHtmlSay(`${name} not added: ${err.message}`, "failure"); }
        finally { submit.disabled = false; }
    };
    body.querySelectorAll(".flow-html-when").forEach(select => select.onchange = () => {
        const flow = flowOf(select);
        if (!flow) return;
        if (select.value === "view" && !flow.html_report?.after_view) {
            // Nothing to save until a view is chosen.
            state.htmlPending.set(flow.id, {when: "view"});
            return _flowHtmlRedraw();
        }
        // The days, the time or the view box of the new choice show before the save answers.
        _flowHtmlSave(flow, {when: select.value});
        _flowHtmlRedraw();
    });
    const saving = id => { const note = document.getElementById(`flow-html-saved-${id}`); if (note) note.textContent = "Saving…"; };
    // A time is typed one part at a time: the box is left alone, and the save waits for a pause.
    body.querySelectorAll(".flow-html-time").forEach(input => input.onchange = () => {
        const flow = flowOf(input);
        if (!flow || !input.value) return;
        _flowHtmlSave(flow, {time: input.value}, 700);
        saving(flow.id);
    });
    body.querySelectorAll(".flow-html-day").forEach(input => input.onchange = () => {
        const days = [...body.querySelectorAll(`.flow-html-day[data-id="${input.dataset.id}"]:checked`)].map(item => item.value);
        if (!days.length) { input.checked = true; return _flowHtmlSay("A weekly refresh needs at least one day.", "attention"); }
        const flow = flowOf(input);
        if (!flow) return;
        _flowHtmlSave(flow, {when: "weekly", days});
        saving(flow.id);
    });
    body.querySelectorAll(".flow-html-view").forEach(select => select.onchange = () => {
        const view = (state.htmlViews || []).find(item => item.key === select.value), flow = flowOf(select);
        if (!view || !flow) return;
        _flowHtmlSave(flow, {when: "view", view: {database: view.database, schema: view.schema, name: view.name}});
        saving(flow.id);
    });
    body.querySelectorAll(".flow-html-run").forEach(button => button.onclick = async () => {
        const flow = flowOf(button), script = state.htmlReports?.script_name || "refresh_and_deploy.py";
        if (!window.confirm(`Refresh "${flow.name}" now?\n\nMetronome pulls the repository, then runs ${script}, which can commit and push the report.`)) return _flowHtmlSay("Run cancelled. Nothing was queued.");
        button.disabled = true;
        try {
            await apiPost(`/api/flows/${flow.id}/run`);
            _flowHtmlSay(`Refresh of ${flow.name} queued. Its worker and progress show at the top of this tab.`, "success");
        } catch (err) { _flowHtmlSay(`${flow.name} not queued: ${err.message}`, "failure"); button.disabled = false; }
        _flowHtmlPoll();
    });
    // Stop, Run history and Remove are the Flows list's own buttons; come back here afterwards.
    // Bound once for each button: the buttons of the pane above outlive a redraw of the lines.
    const once = (button, listener) => { if (button.dataset.htmlBound) return; button.dataset.htmlBound = "true"; button.addEventListener("click", listener); };
    body.querySelectorAll(".flow-delete").forEach(button => once(button, () => { window._flowsReturnView = "html"; }));
    for (const button of document.getElementById("flow-workspace").getElementsByClassName("flow-stop")) once(button, () => setTimeout(_flowHtmlPoll, 1500));
}

function _flowBuilderHtml(catalog, existing = null) {
    if (existing?.id) existing = {...window._flowsState?.flows?.find(flow => flow.id === existing.id), ...existing};
    if (["outlook", "file"].includes(existing?.source_type || existing?._source_type)) {
        return _flowOutlookBuilderHtml(existing);
    }
    if ((existing?.source_type || existing?._source_type) === "python") {
        return _flowPythonBuilderHtml(existing);
    }
    const sites = catalog.sites.filter(site => site.enabled);
    const siteId = existing?.site_id || sites[0]?.id || "";
    const reports = catalog.reports.filter(report => String(report.site_id) === String(siteId) && report.enabled && !report.stale && report.automation?.kind !== "recorded_route");
    const reportId = existing?.report_id || reports[0]?.id || "";
    const report = catalog.reports.find(item => String(item.id) === String(reportId));
    const selections = { ...(existing?.selections || {}) };
    for (const definition of (report?.filters || [])) {
        if (definition.control_type === "week") delete selections[definition.filter_key];
    }
    const scheduleDays = new Set(existing?.schedule_days || []);
    const downloadEstimate = window._flowsState?.estimates?.flow_download;
    const sqlCatalog = window._flowsState?.sqlCatalog || { configured: false, targets: [], scan: {} };
    const sqlDatabases = [...new Set(sqlCatalog.targets.map(item => item.database))];
    const selectedDatabase = existing?.sql_database || sqlDatabases[0] || "";
    const sqlSchemas = [...new Set(sqlCatalog.targets.filter(item => item.database === selectedDatabase).map(item => item.schema))];
    const selectedSchema = existing?.sql_schema || sqlSchemas[0] || "";
    const sqlTables = sqlCatalog.targets.filter(item => item.database === selectedDatabase && item.schema === selectedSchema).map(item => item.table);
    const isGscm = _flowSiteIsGscm(catalog, siteId);
    const isAsap = _flowSiteIsAsap(catalog, siteId);
    const hasWeekFilter = !isGscm && _flowHasWeekFilter(report);
    const periodStrategy = hasWeekFilter ? (existing?.period_strategy || "latest") : "none";
    // GSCM exports through its Nexacro toolbar, which only emits .xlsx.
    const asapTypes = catalog.asap_download_types || [];
    const asapDownloadType = existing?.asap_download_type
        || (existing?.file_format === "csv" ? "csv_file_format" : "excel_plain_text");
    const asapType = asapTypes.find(item => item.key === asapDownloadType) || asapTypes[0];
    const fileFormat = isGscm
        ? "xlsx"
        : (isAsap ? (asapType?.file_format || "xlsx") : (existing?.file_format || "xlsx"));
    const selectedExportViews = existing?.export_views?.length
        ? existing.export_views : _flowExportViewLabels(report);
    const asapCapability = _flowAsapCapabilityState(
        report, selectedExportViews, asapDownloadType,
    );
    const titleInherited = Boolean(existing?.id) && existing?.export_report_title == null;
    const filtersInherited = Boolean(existing?.id) && existing?.export_filter_details == null;
    const titleChecked = titleInherited
        ? (asapCapability.options.export_report_title?.checked ?? true)
        : (existing?.export_report_title ?? true);
    const filtersChecked = filtersInherited
        ? (asapCapability.options.export_filter_details?.checked ?? true)
        : (existing?.export_filter_details ?? true);
    // Recorded pre-processing for the workbook-to-CSV step. GSCM's toolbar
    // export frames every workbook with a blank first column and a non-data
    // first row, so new GSCM flows preselect the trim - still a visible,
    // changeable setting rather than a hardcoded behavior.
    const excelTrim = existing?.excel_trim || (isGscm ? "first_row_and_column" : "none");
    const people = window._flowsState?.people || [];
    const exportViewCount = _flowExportViewLabels(report).length;
    const downloadLinkCount = _flowDownloadLinkLabels(report).length;
    const isDashboard = downloadLinkCount > 0 && exportViewCount === 0;
    const preferredSuffix = isAsap
        ? (asapType?.preferred_suffix || ".xlsx").slice(1) : fileFormat;
    const defaultFilename = isGscm
        ? `{flow}_{export}.${fileFormat}`
        : (exportViewCount > 1 || downloadLinkCount > 1 || !hasWeekFilter
            ? `{flow}_{export}.${preferredSuffix}`
            : `{flow}_{start_period}_{end_period}.${preferredSuffix}`);
    return `
        <div class="flow-builder-shell">
            <div class="flow-builder-main">
                <form id="flow-builder-form" data-id="${existing?.id || ""}" data-site-id="${siteId}" data-source-type="portal" data-replicate-from="${existing?._replicated_from || ""}" data-replicate-recording="${existing?._replicate_recording ? "1" : ""}">
                    ${existing?.id ? "" : `<div class="flow-form-section" id="flow-replicate-section">
                        <div class="flow-section-head"><h2>Start from an existing flow</h2></div>
                        <div class="flow-form-grid">
                            <label class="flow-span-2"><span>Replicate flow</span><div class="flow-file-control"><select id="flow-replicate-source"><option value="">Start from scratch</option>${(window._flowsState?.flows || []).filter(item => item.source_type === "portal").map(item => `<option value="${item.id}" ${String(item.id) === String(existing?._replicated_from || "") ? "selected" : ""}>${esc(item.name)}</option>`).join("")}</select><button type="button" class="btn-secondary" id="flow-replicate-apply">Copy settings</button></div><small id="flow-replicate-status">The copy keeps the source flow untouched. Give the new flow its own name and SQL table.</small></label>
                            <label class="flow-check flow-span-2" id="flow-replicate-recording-field" ${(window._flowsState?.flows || []).find(item => String(item.id) === String(existing?._replicated_from || ""))?.execution_method === "recorded" ? "" : "hidden"}><input id="flow-replicate-recording" type="checkbox" ${existing?._replicate_recording === false ? "" : "checked"}><span>Include its recording <small>Copies the saved recording as a new draft on the new flow; test it before activation. The new flow starts paused.</small></span></label>
                        </div>
                    </div>`}
                    <div class="flow-form-section">
                        <div class="flow-section-head"><h2>Source</h2></div>
                        <div class="flow-form-grid">
                            ${(isGscm || isAsap) ? `<label><span>Method</span><select id="flow-execution-method"><option value="catalog" ${existing?.execution_method === 'catalog' ? 'selected' : ''}>Use detected controls</option><option value="recorded" ${existing?.execution_method !== 'catalog' ? 'selected' : ''}>Record my actions</option></select></label><div>${existing?.id ? '<button type="button" class="btn-secondary" id="flow-record-review">Review recording</button>' : '<button type="submit" class="btn-secondary" id="flow-record-start">Record actions</button>'}</div>` : ''}
                            <label><span>Flow name</span><input id="flow-name" required maxlength="200" value="${esc(existing?.name || "")}" placeholder="Weekly report download"></label>
                            <label><span>Website</span><select id="flow-site" required>${sites.length ? sites.map(site => `<option value="${site.id}" ${String(site.id) === String(siteId) ? "selected" : ""}>${esc(site.name)}</option>`).join("") : '<option value="">Add a website first</option>'}</select></label>
                            <label class="flow-span-2"><span>${isGscm ? "Bookmark" : "Report"}</span><div class="flow-file-control"><select id="flow-report" required>${_flowReportOptions(catalog, siteId, reportId)}</select><button type="button" class="btn-secondary" id="flow-scan-report-now">${isGscm ? "Rescan bookmark" : "Scan report"}</button></div><small id="flow-report-scan-status">${isGscm ? "Rescan to confirm this bookmark is still on the GSCM home screen." : "Scan this report to discover its filters and options without running a full catalog scan."}</small></label>
                        </div>
                    </div>
                    <div class="flow-form-section" id="flow-report-filters" ${isGscm ? "hidden" : ""}>
                        <div class="flow-section-head"><h2>Report filters</h2></div>
                        <div class="flow-form-grid">${report && report.filters.filter(filter => filter.enabled && filter.control_type !== "week").length ? report.filters.filter(filter => filter.enabled && filter.control_type !== "week").map(definition => `
                            <label><span>${esc(definition.label)}${definition.required ? " *" : ""}</span>${_flowFilterControl(definition, selections[definition.filter_key])}</label>`).join("") : '<p class="flow-inline-empty">This report has no configured filters.</p>'}</div>
                    </div>
                    <div class="flow-form-section" id="flow-export-views-section" ${isDashboard || isGscm ? "hidden" : ""}>
                        <div class="flow-section-head"><h2>Export views</h2></div>
                        <div class="flow-form-grid" id="flow-export-views">${_flowExportViewsHtml(report, existing?.export_views)}</div>
                    </div>
                    <div class="flow-form-section" id="flow-download-links-section" ${isDashboard && !isGscm ? "" : "hidden"}>
                        <div class="flow-section-head"><h2>Download links</h2></div>
                        <div class="flow-form-grid" id="flow-download-links">${_flowDownloadLinksHtml(report, existing?.download_links)}</div>
                    </div>
                    <div class="flow-form-section">
                        <div class="flow-section-head"><h2>Download behavior</h2></div>
                        <div class="flow-form-grid">
                            <label ${isGscm ? "hidden" : ""}><span>Period</span><select id="flow-period-strategy"><option value="none" ${periodStrategy === "none" ? "selected" : ""}>No period selection</option><option value="latest" ${periodStrategy === "latest" ? "selected" : ""}>Start to latest available</option><option value="fixed" ${periodStrategy === "fixed" ? "selected" : ""}>Fixed start + end</option><option value="rolling" ${periodStrategy === "rolling" ? "selected" : ""}>Rolling X-week window</option></select><small id="flow-period-help">${hasWeekFilter ? "Latest available comes from ASAP discovery." : "This report has no Sell-out Week prompt."}</small></label>
                            <label ${isGscm ? "hidden" : ""}><span>File grouping</span><select id="flow-download-mode"><option value="single" ${!["one_per_period", "one_per_week"].includes(existing?.download_mode) ? "selected" : ""}>One file for the full range</option><option value="one_per_period" ${["one_per_period", "one_per_week"].includes(existing?.download_mode) ? "selected" : ""}>One file every X weeks</option></select></label>
                            <label><span>Download type</span><select id="flow-file-format" ${isGscm ? "disabled" : ""}>${isGscm
                                ? `<option value="xlsx" selected>Excel workbook (.xlsx)</option>`
                                : isAsap
                                    ? asapTypes.map(item => `<option value="${esc(item.key)}" ${item.key === asapDownloadType ? "selected" : ""} ${asapCapability.known && !asapCapability.availableTypes.has(item.key) ? "disabled" : ""}>${esc(item.label)}</option>`).join("")
                                    : `<option value="xlsx" ${fileFormat === "xlsx" ? "selected" : ""}>Excel workbook (.xlsx)</option><option value="csv" ${fileFormat === "csv" ? "selected" : ""}>CSV (.csv)</option>`}</select><small id="flow-download-type-help">${isGscm ? "GSCM's toolbar export only emits Excel. The original workbook is kept and normalized to CSV for SQL." : isAsap && !asapCapability.known ? "Export Wizard availability is unverified; scan the report or the runner will verify it live." : "Unsupported types are disabled from the latest scan."}</small></label>
                            <label id="flow-export-report-title-row" class="flow-check flow-span-2" ${isAsap ? "" : "hidden"}><input id="flow-export-report-title" type="checkbox" data-inherit="${titleInherited}" ${titleChecked ? "checked" : ""} ${asapCapability.known && !asapCapability.options.export_report_title?.available ? "disabled" : ""}><span>Export Report Title</span><small>${titleInherited ? "Inherited from ASAP until a scan observes a consistent state." : "The runner enforces this saved Export Wizard choice."}</small></label>
                            <label id="flow-export-filter-details-row" class="flow-check flow-span-2" ${isAsap ? "" : "hidden"}><input id="flow-export-filter-details" type="checkbox" data-inherit="${filtersInherited}" ${filtersChecked ? "checked" : ""} ${asapCapability.known && !asapCapability.options.export_filter_details?.available ? "disabled" : ""}><span>Export filter details</span><small>${filtersInherited ? "Inherited from ASAP until a scan observes a consistent state." : "The runner enforces this saved Export Wizard choice."}</small></label>
                            <label><span>Excel pre-processing</span><select id="flow-excel-trim"><option value="none" ${excelTrim === "none" ? "selected" : ""}>None</option><option value="first_row_and_column" ${excelTrim === "first_row_and_column" ? "selected" : ""}>Drop first row and first column (GSCM report frame)</option></select><small>Applied while normalizing the downloaded workbook to CSV, before headers are detected and before any transformation or SQL handoff. Recorded on every run.</small></label>
                            <label><span>Browser mode</span><select id="flow-browser-mode"><option value="headless" ${existing?.browser_mode !== "headed" ? "selected" : ""}>Run in background</option><option value="headed" ${existing?.browser_mode === "headed" ? "selected" : ""}>Show browser</option></select><small id="flow-browser-mode-help">Headless is best for routine runs.</small></label>
                            <label><span>Parallel downloads</span><select id="flow-download-parallelism" aria-describedby="flow-download-parallelism-help" >${Array.from({length:32}, (_, i) => i + 1).map(n => `<option value="${n}" ${n === Number(existing?.download_parallelism || 1) ? 'selected' : ''}>${n}</option>`).join('')}</select><small id="flow-download-parallelism-help" aria-live="polite"></small></label>
                            <label class="flow-week-field"><span>Sell-out Week - start</span><select id="flow-start-week" required><option value="">Choose a discovered week...</option>${_flowDiscoveredWeeks(report, existing?.start_week || "")}</select></label>
                            <label class="flow-week-field"><span>Sell-out Week - end</span><select id="flow-end-week" required><option value="">Choose a discovered week...</option>${_flowDiscoveredWeeks(report, existing?.end_week || "")}</select></label>
                            <label id="flow-window-weeks-field"><span>Weeks per download</span><input id="flow-window-weeks" type="number" min="1" max="105" value="${esc(existing?.window_weeks || 1)}"><small>Each file covers this many consecutive weeks.</small></label>
                            <label><span>Output files</span><select id="flow-output-mode"><option value="run_folders" ${existing?.output_mode !== "direct_replace" ? "selected" : ""}>Separate runs · keep last 3</option><option value="direct_replace" ${existing?.output_mode === "direct_replace" ? "selected" : ""}>Fixed file path · replace previous output</option></select><small id="flow-output-mode-help">${existing?.output_mode === "direct_replace" ? "The full validated bundle is published directly. Only an identical resolved filename is replaced; date and week tokens intentionally create additional files." : "Each run downloads into its own #id_dd-mm-yyyy subfolder; only the newest 3 are kept."}</small></label>
                            ${_flowDestinationHtml(existing)}
                            <label class="flow-span-2"><span>Filename template</span><input id="flow-filename" required value="${esc(existing?.filename_template || defaultFilename)}"><small>Use {export} for separate files. Add {date} only if you want a new filename each day.</small></label>
                        </div>
                    </div>
                    <div class="flow-form-section">
                        <div class="flow-section-head"><h2>Transformation</h2></div>
                        <div class="flow-form-grid">
                            <label class="flow-check flow-span-2"><input id="flow-transform-enabled" type="checkbox" ${existing?.transform_enabled ? "checked" : ""}><span>Transform downloaded files before SQL insertion</span></label>
                            ${_flowExcelHtml(existing)}
                            <div id="flow-transform-fields" class="flow-form-grid flow-span-2">
                                <label class="flow-span-2"><span>Transformation script</span><div class="flow-file-control"><input id="flow-transform-script" required value="${esc(existing?.transform_script_path || "")}" placeholder="Absolute worker path to a .py, .ps1, or .exe script"><button type="button" class="btn-secondary" id="flow-transform-browse">Browse...</button><input id="flow-transform-file" type="file" accept=".py,.ps1,.exe" hidden></div><small>Enter an absolute worker-visible path, including an MX Share UNC path, or upload a script. Python/EXE scripts receive --input and --output; PowerShell receives -InputPath and -OutputPath. The script must create one CSV in script_results per download. Those outputs become the SQL input.</small></label>
                            </div>
                        </div>
                    </div>
                    <div class="flow-form-section">
                        <div class="flow-section-head"><h2>Ownership and failure alerts</h2></div>
                        <div class="flow-form-grid">
                            ${_flowOwnerFieldHtml(existing, people)}
                        </div>
                    </div>
                    <div class="flow-form-section">
                        <div class="flow-section-head"><h2>Schedule and SQL handoff</h2></div>
                        <div class="flow-form-grid">
                            <label><span>Schedule</span><select id="flow-schedule-type"><option value="manual" ${existing?.schedule_type === "manual" || !existing ? "selected" : ""}>Manual</option><option value="daily" ${existing?.schedule_type === "daily" ? "selected" : ""}>Daily</option><option value="weekly" ${existing?.schedule_type === "weekly" ? "selected" : ""}>Weekly</option><option value="monthly" ${existing?.schedule_type === "monthly" ? "selected" : ""}>Monthly</option></select></label>
                            <label><span>Run time</span><input id="flow-schedule-time" type="time" value="${esc(existing?.schedule_time || "08:00")}"></label>
                            <fieldset class="flow-weekdays flow-span-2"><legend>Weekdays</legend>${_FLOW_WEEKDAYS.map(day => `<label><input type="checkbox" value="${day}" ${scheduleDays.has(day) ? "checked" : ""}> ${day.slice(0, 3)}</label>`).join("")}</fieldset>
                            <label id="flow-schedule-day-field"><span>Day of month</span><input id="flow-schedule-day" type="number" min="1" max="31" value="${esc(existing?.schedule_day || 1)}"><small>Months without that day are skipped.</small></label>
                            ${_flowTriggersHtml(existing)}
                            <label class="flow-check flow-span-2"><input id="flow-sql-enabled" type="checkbox" ${existing?.sql_handoff_enabled ? "checked" : ""} ${!sqlCatalog.configured ? "disabled" : ""}><span>Insert downloaded file into SQL after download</span></label>
                            <div id="flow-sql-fields" class="flow-form-grid flow-span-2">
                                <label><span>Write behavior</span><select id="flow-sql-mode"><option value="append" ${existing?.sql_mode !== "replace" ? "selected" : ""}>Append rows</option><option value="replace" ${existing?.sql_mode === "replace" ? "selected" : ""}>Replace all rows</option></select><small>Replace all rows deletes every row in the table and loads the file from this run instead. The table itself is kept, with its grants, indexes, and constraints; a table that does not exist yet is created. New CSV columns are added as nullable TEXT and older target columns remain. The SQL account needs USAGE and CREATE on the schema, and ownership of an existing target.</small></label>
                                <label class="flow-check flow-span-2"><input id="flow-sql-uppercase" type="checkbox" ${existing?.sql_uppercase ? "checked" : ""}><span>Uppercase all text values</span><small>Every value below the header row is uppercased on the way into SQL (ABC123 stays ABC123, "Berlin" becomes "BERLIN"). Numbers are unaffected. Original casing is not stored.</small></label>
                                <label><span>Database</span><select id="flow-sql-database">${sqlDatabases.map(value => `<option ${value === selectedDatabase ? "selected" : ""}>${esc(value)}</option>`).join("")}</select></label>
                                <label><span>Schema</span><select id="flow-sql-schema">${sqlSchemas.map(value => `<option ${value === selectedSchema ? "selected" : ""}>${esc(value)}</option>`).join("")}</select></label>
                                <label><span>Table</span><input id="flow-sql-table" list="flow-sql-table-options" maxlength="63" value="${esc(existing?.sql_table || sqlTables[0] || "")}" placeholder="Existing or new table name"><datalist id="flow-sql-table-options">${sqlTables.map(value => `<option value="${esc(value)}"></option>`).join("")}</datalist><small>Append rows requires an existing table. Replace all rows may create this name in the selected schema. New table names are lowercased with spaces converted to underscores automatically; existing tables keep their exact names.</small></label>
                                ${_flowSqlOwnerHtml(existing)}
                                ${_flowSqlLinkHtml(existing)}
                                ${_flowViewRefreshHtml(existing)}
                            </div>
                            ${_flowEmailHtml(existing)}
                            <div class="flow-span-2 flow-dialog-help">${sqlCatalog.configured ? `SQL catalog: ${sqlCatalog.targets.length} table(s), last scan ${sqlCatalog.scan?.last_scan_at ? esc(timeAgo(sqlCatalog.scan.last_scan_at)) : "not run"}${Number.isFinite(Number(sqlCatalog.scan?.duration_ms)) ? ` (${_flowDuration(sqlCatalog.scan.duration_ms)})` : ""}.` : `SQL handoff unavailable. ${esc((sqlCatalog.missing || []).join(", "))}`} <button type="button" class="btn-sm" id="flow-sql-refresh" ${!sqlCatalog.configured ? "disabled" : ""}>Refresh SQL targets</button></div>
                        </div>
                    </div>
                    <div class="flow-form-error" role="alert"></div><div class="flow-builder-actions"><button type="button" class="btn-secondary" id="flow-builder-cancel">Cancel</button><button type="submit" class="btn-primary">${existing?.id ? "Save changes" : "Create flow"}</button></div>
                </form>
            </div>
        </div>`;
}

function _flowDuration(ms) {
    if (!Number.isFinite(Number(ms))) return "Not available";
    const seconds = Math.max(0, Math.round(Number(ms) / 1000));
    if (seconds < 60) return `${seconds}s`;
    const minutes = Math.floor(seconds / 60);
    const remainder = seconds % 60;
    return remainder ? `${minutes}m ${remainder}s` : `${minutes}m`;
}

function _flowTimingSummary(timings) {
    const phases = (timings || []).filter(item => item.phase !== "total");
    return phases.length ? phases.map(item => `${esc(item.phase.replaceAll("_", " "))}: ${_flowDuration(item.duration_ms)}`).join(" · ") : "No phase timing yet";
}

/** The discovered reports as the folder tree the portal itself shows.
 *
 *  A GSCM scan catalogues every bookmark under Public > MDM > Channel Site >
 *  ..., which is hundreds of rows. Grouping only by the first path segment
 *  would put all of them in one "Public" pile, so each level of the path
 *  becomes its own collapsible group, deepest folders holding the reports.
 *  While a filter is active every group is open, so matches are visible
 *  without hunting through collapsed folders. */
function _flowCatalogTreeHtml(reports, reportRow, openTopics, filter = "", depth = 0, prefix = "") {
    const leaves = [];
    const groups = new Map();
    for (const report of reports) {
        const path = report.automation?.category_path || [];
        const segment = path[depth];
        // The last path segment is the report itself, not a folder.
        if (!segment || depth >= path.length - 1) { leaves.push(report); continue; }
        if (!groups.has(segment)) groups.set(segment, []);
        groups.get(segment).push(report);
    }
    const folders = [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([segment, items]) => {
        const key = prefix ? `${prefix} › ${segment}` : segment;
        const stale = items.filter(report => report.stale).length;
        const open = filter || openTopics.has(key) ? "open" : "";
        return `<details class="flow-catalog-group" data-topic="${esc(key)}" ${open}><summary><strong>${esc(segment)}</strong> · ${items.length} report${items.length === 1 ? "" : "s"}${stale ? ` · ${stale} stale` : ""}</summary><div class="flow-catalog-list">${_flowCatalogTreeHtml(items, reportRow, openTopics, filter, depth + 1, key)}</div></details>`;
    }).join("");
    return folders + (leaves.length ? leaves.map(reportRow).join("") : "");
}

/** Scan controls for one website. ASAP offers a cheap names-only pass because
 *  a full menu walk opens every report; GSCM's bookmark sweep is one screen. */
function _flowSiteScanButtons(site, activeScan) {
    if (activeScan) {
        return `<button class="btn-sm btn-outline btn-danger-outline flow-stop-scan" data-id="${activeScan.id}" aria-label="Stop active scan of ${esc(site.name)}">Stop scan</button>`;
    }
    if (site.adapter === FLOW_GSCM_ADAPTER) {
        return `<button class="btn-sm flow-scan-site" data-id="${site.id}" title="Read the bookmarks saved on the GSCM home screen">Scan bookmarks</button>`;
    }
    if (site.supports_discovery === false) return "";
    return `<button class="btn-sm flow-scan-site-quick" data-id="${site.id}" title="Catalog report names and menu paths only - fast, no filters">Quick scan</button><button class="btn-sm flow-scan-site" data-id="${site.id}" title="Open every report and discover all filters and options">Full scan</button>`;
}

function _flowScanTargetsReport(scan, report) {
    if (String(scan?.job?.target_report?.id || "") === String(report.id)) return true;
    if (scan?.trigger_type !== "report") return false;
    const reportPath = report.automation?.category_path || [];
    return (scan.job?.discovery?.report_paths || []).some(path =>
        JSON.stringify(path) === JSON.stringify(reportPath));
}

function _flowCatalogHtml(catalog, scans, estimates, workers = []) {
    const latestBySite = new Map();
    scans.forEach(scan => { if (!latestBySite.has(scan.site_id)) latestBySite.set(scan.site_id, scan); });
    const scanEstimate = estimates.catalog_scan;
    const onlineWorkers = workers.filter(worker => worker.status !== "offline");
    const activeStatuses = new Set(["queued", "claimed", "running"]);
    const workerMessage = onlineWorkers.length
        ? `${onlineWorkers.length} BI desktop worker${onlineWorkers.length === 1 ? "" : "s"} online`
        : "No BI desktop worker online";
    const scanMonitor = scan => {
        if (!scan) return "Never scanned";
        const total = scan.timings?.find(item => item.phase === "total");
        const active = activeStatuses.has(scan.status);
        const elapsedFrom = scan.started_at || scan.claimed_at || scan.created_at;
        const elapsed = active && elapsedFrom ? `Elapsed ${_flowDuration(Date.now() - new Date(elapsedFrom))}` : "";
        const waiting = scan.status === "queued" && !onlineWorkers.length
            ? "Waiting for BI desktop worker to start."
            : (scan.progress?.message || (scan.status === "queued" ? "Waiting for worker to claim this scan." : ""));
        const timing = total ? `Actual ${_flowDuration(total.duration_ms)} · ${_flowTimingSummary(scan.timings)}` : [elapsed, _flowTimingSummary(scan.timings)].filter(Boolean).join(" · ");
        return `${_flowStatusBadge(scan.status)}<small>${esc(waiting)}</small><small>${esc(timing || "No phase timing yet")}</small>${scan.error ? `<small class="flow-error">${esc(scan.error)}</small>` : ""}`;
    };
    const activeScans = scans.filter(scan => activeStatuses.has(scan.status));
    const scanBusy = activeScans.length > 0;
    const reportRow = report => {
        // A GSCM bookmark has no Metronome-side prompts to count: GSCM stores
        // the filters, so describing it by "0 discovered filters" would read
        // as a broken scan rather than as the design.
        const detail = report.automation?.kind === "gscm_favorite"
            ? "GSCM bookmark · filters saved in GSCM"
            : `${report.filters.filter(filter => filter.enabled && !filter.stale).length} discovered filters · ${_flowExportViewLabels(report).length} export view(s)${report.automation?.download_links?.length ? ` · ${report.automation.download_links.length} download link(s)` : ""}`;
        const activeScan = activeScans.find(scan => _flowScanTargetsReport(scan, report));
        const action = activeScan
            ? `<button class="btn-sm btn-outline btn-danger-outline flow-stop-scan" data-id="${activeScan.id}" aria-label="Stop scan of ${esc(report.name)}">Stop scan</button>`
            : `<button class="btn-sm flow-scan-report" data-id="${report.id}" ${scanBusy ? "disabled" : ""}>Refresh</button>`;
        return `<div class="flow-catalog-row"><span><strong>${esc(report.name)}</strong><small>${esc(detail)}</small><small>${esc((report.automation?.category_path || []).join(" > "))}</small></span><span>${report.stale ? "Stale" : `Seen ${esc(timeAgo(report.last_seen_at))}`}</span>${action}</div>`;
    };
    const filter = (window._flowsState?.catalogFilter || "").trim().toLowerCase();
    const visibleReports = filter
        ? catalog.reports.filter(report =>
            report.name.toLowerCase().includes(filter)
            || (report.automation?.category_path || []).join(" ").toLowerCase().includes(filter))
        : catalog.reports;
    const openTopics = window._flowsState?.openCatalogTopics || new Set();
    const groupedReports = _flowCatalogTreeHtml(visibleReports, reportRow, openTopics, filter);
    const latestScan = scans[0];
    const scanEvents = window._flowsState?.scanEvents || [];
    const logEntries = scanEvents.map(event => `<div>${esc((event.created_at || "").slice(11, 19))} [${esc(event.stage || event.status)}] ${esc(event.message || "")}</div>`).join("");
    return `
        <div class="flow-discovery-summary">
            <div><h2>Portal discovery</h2><p>Metronome scans ASAP's visible menus, reports, filters, and options, and GSCM's saved home-screen bookmarks. Missing entries are marked stale, never deleted.</p></div>
            <dl><div><dt>Estimated full scan</dt><dd>${_flowDuration(scanEstimate?.estimated_ms)}</dd></div><div><dt>Estimate source</dt><dd>${esc(scanEstimate?.source || "No history")}</dd></div><div><dt>Worker</dt><dd>${esc(workerMessage)}</dd></div></dl>
        </div>
        <div class="flow-catalog-grid">
            <section><div class="flow-panel-head"><div><h2>Websites</h2><p>Authentication, discovery scope, and weekly scan schedule.</p></div><button class="btn-secondary" id="flow-add-site">Add website</button></div>
                ${catalog.sites.length ? `<div class="flow-catalog-list">${catalog.sites.map(site => { const scan = latestBySite.get(site.id); const activeScan = scan && activeStatuses.has(scan.status) ? scan : null; return `<div class="flow-catalog-row"><button class="flow-catalog-main flow-edit-site" data-id="${site.id}"><span><strong>${esc(site.name)}</strong><small>${esc(site.auth_url || site.base_url || "No URL")}</small><small>${site.discovery_enabled ? `Weekly ${esc(site.discovery_weekday)} at ${esc(site.discovery_time)}` : "Automatic scan disabled"}</small></span></button><span>${scanMonitor(scan)}</span><span class="flow-row-actions">${_flowSiteScanButtons(site, activeScan)}</span></div>`; }).join("")}</div>` : '<p class="flow-inline-empty">No websites configured.</p>'}
                <div class="flow-panel-head" style="margin-top:16px"><div><h2>Scan log</h2><p>${latestScan ? `Scan #${latestScan.id} · ${esc(latestScan.status)}${scanBusy ? " · updating every 5s" : ""}` : "No scans yet."}</p></div>${latestScan && activeStatuses.has(latestScan.status) ? `<button class="btn-sm btn-outline btn-danger-outline flow-stop-scan" data-id="${latestScan.id}" aria-label="Stop scan ${latestScan.id}">Stop scan</button>` : ""}</div>
                <div id="flow-scan-log" style="font-family:ui-monospace,Consolas,monospace;font-size:0.72rem;line-height:1.45;max-height:320px;overflow:auto;border:1px solid var(--border);border-radius:8px;padding:10px;white-space:pre-wrap;word-break:break-word">${logEntries || '<span style="color:var(--text-dim)">Scan progress events appear here while a scan runs.</span>'}</div>
            </section>
            <section><div class="flow-panel-head"><div><h2>Discovered reports</h2><p>Catalog from successful scans, in the portal's own folder structure.</p></div><input id="flow-catalog-filter" type="search" placeholder="Filter ${catalog.reports.length} report(s)..." value="${esc(window._flowsState?.catalogFilter || "")}" style="min-width:220px"></div>
                ${!catalog.reports.length ? '<p class="flow-inline-empty">No reports discovered yet.</p>'
                    : !visibleReports.length ? '<p class="flow-inline-empty">No report matches that filter.</p>'
                    : groupedReports}
            </section>
        </div>`;
}

function _flowRunsHtml(runs) {
    const state = window._flowsState || {};
    const filter = state.runFilter || {};
    const controls = `<div class="flow-panel-head flow-run-filters"><div><h2>Run history</h2><p>Filter by Flow and result.</p></div><label>Flow <select id="flow-runs-flow"><option value="">All Flows</option>${(state.flows || []).map(flow => `<option value="${flow.id}" ${Number(filter.flowId) === flow.id ? "selected" : ""}>${esc(flow.name)}</option>`).join("")}</select></label><label>Status <select id="flow-runs-status"><option value="">All statuses</option>${["queued", "claimed", "running", "succeeded", "failed", "cancelled"].map(value => `<option value="${value}" ${filter.status === value ? "selected" : ""}>${esc(value)}</option>`).join("")}</select></label></div>`;
    return `${controls}<div id="flow-runs-table">${_flowRunsTableHtml(runs)}</div>`;
}

function _flowRunsTableHtml(runs) {
    const state = window._flowsState || {};
    if (!runs.length) return '<div class="flow-inline-empty">No runs match these filters.</div>';
    const rows = runs.map(run => {
        const artifacts = Array.isArray(run.artifacts) ? run.artifacts : [];
        const total = run.timings?.find(item => item.phase === "total");
        const duration = total?.duration_ms
            ?? (run.started_at && run.finished_at
                ? new Date(run.finished_at) - new Date(run.started_at) : null);
        const sourceType = run.job?.flow?.source_type || "portal";
        const workerMode = sourceType === "file"
            ? "Local file"
            : run.html_report
                ? "HTML report"
            : sourceType === "python"
                ? "Python scripts"
            : run.job?.execution?.browser_mode === "headed"
                ? "Headed browser" : "Headless browser";
        const totalFiles = (run.job?.downloads?.periods?.length || 1)
            * ((run.job?.report?.export_views?.length || 0) || 1);
        const doneFiles = (run.job?.resume?.completed?.length || 0)
            + artifacts.filter(item => item?.status === "saved" && item.file_path).length;
        const resumable = sourceType === "portal"
            && ["failed", "cancelled"].includes(run.status)
            && doneFiles > 0 && doneFiles < totalFiles;
        return `<tr><td>#${run.id}<small>${esc(timeAgo(run.created_at))}</small></td><td>${esc(run.flow_name)}</td><td>${_flowStatusBadge(run.status)}</td><td>${esc(run.requested_by || run.trigger_type)}</td><td>${esc(run.worker_id || "Waiting")}<small>${workerMode}</small></td><td>${duration === null ? "Pending" : _flowDuration(duration)}<small>${_flowTimingSummary(run.timings)}</small></td><td>${run.error ? `<span class="flow-error">${esc(run.error)}</span>` : esc(run.progress?.message || `${artifacts.length} file(s)`)}${run.view_refresh ? `<small>${run.view_refresh.deferred_to_pipeline ? "Materialized views refresh in the parent pipeline" : `Materialized views: ${run.view_refresh.completed} of ${run.view_refresh.total} refreshed${run.view_refresh.sql_committed ? " · SQL insertion committed" : ""}`}</small>` : ""}${run.email ? `<small class="flow-email-status ${esc(run.email.status || "none")}">${esc(_flowEmailStatusText(run.email))}</small>` : ""}${run.html_report ? `<small class="flow-html-mode-label">${esc(run.html_report.history)}</small>` : ""}${sourceType === "python" ? `<small>Exit: ${esc(run.live?.processes?.[0]?.exit_code ?? (run.status === "succeeded" ? 0 : "—"))} · Last stage: ${esc(run.live?.stage || "—")}</small>` : ""}</td><td class="flow-row-actions">${resumable ? `<button class="btn-sm flow-resume" data-id="${run.id}" title="Queue a run that skips the ${doneFiles} file(s) already saved">Resume · ${doneFiles} of ${totalFiles} saved</button>` : ""}${run.view_refresh?.retry?.status === "eligible" ? `<button class="btn-sm flow-retry-views" data-id="${run.id}" title="${esc(run.view_refresh.retry.message)}">Retry view refresh</button>` : ""}<a class="btn-sm btn-outline" href="/flow-runs/${run.id}" target="_blank" rel="noopener">Expanded logs</a></td></tr>`;
    }).join("");
    return `<div class="flow-table-wrap"><table class="flow-table"><thead><tr><th>Run</th><th>Flow</th><th>Status</th><th>Requested</th><th>Worker</th><th>Duration</th><th>Result</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>${state.runsPageFull ? '<p><button type="button" class="btn-secondary" id="flow-runs-more">Show more</button></p>' : ""}`;
}

// Draw the runs held in the state. Only the table is replaced, and only when it would
// read differently, so a filter stays open and a button is not swapped under the pointer.
function _flowDrawRuns(state) {
    if (state !== window._flowsState || state.view !== "runs") return;
    const holder = document.getElementById("flow-runs-table");
    if (!holder) {
        document.getElementById("flow-workspace").innerHTML = _flowRunsHtml(state.runs);
        state.runsTableHtml = _flowRunsTableHtml(state.runs);
        _bindFlowWorkspace();
        return;
    }
    const html = _flowRunsTableHtml(state.runs);
    if (html === state.runsTableHtml) return;
    state.runsTableHtml = html;
    const focusId = holder.contains(document.activeElement) ? document.activeElement.id : "";
    holder.innerHTML = html;
    _bindFlowWorkspace();
    if (focusId) document.getElementById(focusId)?.focus();
}

async function _flowLoadRuns(append = false) {
    const state = window._flowsState;
    const request = state.runsRequest = (state.runsRequest || 0) + 1;
    const query = new URLSearchParams({limit: "100"});
    if (state.runFilter?.flowId) query.set("flow_id", state.runFilter.flowId);
    if (state.runFilter?.status) query.set("status", state.runFilter.status);
    if (append && state.runs.length) query.set("before_id", state.runs[state.runs.length - 1].id);
    state.runsAsked = (state.runsAsked || 0) + 1;
    let page;
    try { page = await api(`/api/flows/runs?${query}`); } finally { state.runsAsked--; }
    // Only the newest request may draw: an older answer can arrive after a newer one.
    if (state !== window._flowsState || request !== state.runsRequest) return;
    state.runs = append ? [...state.runs, ...page] : page;
    state.runsPageFull = page.length === 100;
    _flowDrawRuns(state);
}

// Ask again for every page on screen, newest first: a run on a page opened with
// "Show more" may have ended too, and the activity snapshot no longer lists it.
async function _flowRefreshRuns(state) {
    const request = state.runsRequest = (state.runsRequest || 0) + 1;
    const shown = state.runs.length;
    let runs = [], full = false;
    for (let pages = 0; pages < 10; pages++) {
        const query = new URLSearchParams({limit: "100"});
        if (state.runFilter?.flowId) query.set("flow_id", state.runFilter.flowId);
        if (state.runFilter?.status) query.set("status", state.runFilter.status);
        if (runs.length) query.set("before_id", runs[runs.length - 1].id);
        const page = await api(`/api/flows/runs?${query}`);
        if (state !== window._flowsState || request !== state.runsRequest) return false;
        runs = runs.concat(page);
        full = page.length === 100;
        if (!full || runs.length >= shown) break;
    }
    state.runs = runs;
    state.runsPageFull = full;
    _flowDrawRuns(state);
    return true;
}

// Which runs exist and where each stands: when this changes, the run list is out of date.
function _flowRunsSignature(activity) {
    return JSON.stringify([activity.active_runs.map(run => [run.id, run.status]), activity.latest_runs.map(run => [run.id, run.status])]);
}

// Run history follows the runs while it is open. Every 5 s the light activity snapshot
// moves the status and progress of the runs on screen; the runs themselves are asked for
// again only when one was queued, started or ended.
async function _flowRunsPoll() {
    const state = window._flowsState;
    clearTimeout(state?.runsTimer);
    if (!state || state.view !== "runs" || currentPage !== "flows" || document.hidden) return;
    if (state.runsPolling) return;
    state.runsPolling = true;
    try {
        const activity = await api("/api/flows/activity");
        if (state !== window._flowsState || state.view !== "runs") return;
        state.activity = activity;
        const signature = _flowRunsSignature(activity);
        if (signature !== state.runsSignature) {
            // A filter or "Show more" the person just used comes first; this waits a round.
            if (!state.runsAsked && await _flowRefreshRuns(state)) state.runsSignature = signature;
        } else {
            const active = new Map(activity.active_runs.map(run => [run.id, run]));
            for (const run of state.runs) {
                const now = active.get(run.id);
                if (now) Object.assign(run, {status: now.status, live: now.live, progress: now.progress, started_at: now.started_at});
            }
            _flowDrawRuns(state);
        }
    } catch (_) {
        // The next round asks again; what is on screen stays.
    } finally { state.runsPolling = false; }
    if (state === window._flowsState && state.view === "runs") state.runsTimer = setTimeout(_flowRunsPoll, 5000);
}

// Resume and Retry view refresh queue a run: show it here, where the person is looking.
async function _flowReloadRunsAfter(button) {
    try { await _flowLoadRuns(); } catch (err) { toast("Run history could not load: " + err.message); }
    if (button.isConnected) button.disabled = false;
}

// Opening Run history asks for the runs again: what the page loaded may be minutes old.
// The activity snapshot is taken first, so a run that moves while the list is on its way
// still reads as a change on the next round.
async function _flowOpenRuns() {
    const state = window._flowsState;
    state.runsSignature = null;
    let signature = null;
    try { signature = _flowRunsSignature(await api("/api/flows/activity")); } catch (_) {}
    if (state !== window._flowsState || state.view !== "runs") return;
    try { await _flowLoadRuns(); state.runsSignature = signature; }
    catch (err) { toast("Run history could not load: " + err.message); }
    if (state !== window._flowsState || state.view !== "runs") return;
    clearTimeout(state.runsTimer);
    state.runsTimer = setTimeout(_flowRunsPoll, 5000);
}

async function renderFlows() {
    const requestId = navigationRequestId;
    await (window._currentUserReady || Promise.resolve());
    const [catalog, flows, runs, workers, scans, estimates, sqlCatalog, people, remoteControl] = await Promise.all([
        api("/api/flows/catalog"), api("/api/flows"), api("/api/flows/runs"), api("/api/flows/workers"),
        api("/api/flows/scans"), api("/api/flows/estimates"), api("/api/flows/sql/catalog"), api("/api/people"),
        api("/api/system/remote-flow-control").catch(() => null),
    ]);
    // The HTML Reports tab loads its own settings and views when it opens.
    const htmlReports = null;
    window._remoteFlowControlStatus = remoteControl;
    let scanEvents = [];
    if (scans[0]) {
        try { scanEvents = (await api(`/api/flows/scans/${scans[0].id}/events`)).events || []; } catch (_) {}
    }
    if (requestId !== navigationRequestId || currentPage !== "flows") return "";
    window._flowsState = {
        catalog, flows, runs, workers, scans, estimates, sqlCatalog, people, scanEvents, htmlReports,
        openCatalogTopics: new Set(), view: "list", classification: "production",
        runFilter: {}, runsPageFull: runs.length === 100,
    };
    if (window._flowOpenMatches) {
        // Arriving from the dashboard: every source with a match is open, as after choosing a filter.
        window._flowOpenMatches = false;
        const opened = _flowOpenGroups();
        for (const flow of _flowVisibleFlows()) opened.add(_flowSourceGroup(flow));
        try { sessionStorage.setItem("metronome.flowGroups", JSON.stringify([...opened])); } catch (_) {}
    }
    return `
        <div class="page-header flow-page-header"><div><h1>Flows</h1><p class="subtitle">Acquire data from files, Outlook, Python scripts, or website reports, and refresh HTML reports, on the authenticated BI desktop.</p></div><button class="btn-primary" id="flow-create">Create flow</button></div>
        <div class="flow-tabs" role="tablist" aria-label="Flow views"><button id="flow-tab-list" class="active" role="tab" aria-selected="true" aria-controls="flow-workspace" data-flow-view="list">Flows</button><button id="flow-tab-html" role="tab" aria-selected="false" aria-controls="flow-workspace" data-flow-view="html">HTML Reports</button><button id="flow-tab-catalog" role="tab" aria-selected="false" aria-controls="flow-workspace" data-flow-view="catalog">Catalog</button><button id="flow-tab-runs" role="tab" aria-selected="false" aria-controls="flow-workspace" data-flow-view="runs">Run history</button><button id="flow-tab-settings" role="tab" aria-selected="false" aria-controls="flow-workspace" data-flow-view="settings">Settings</button></div>
        <div id="flow-workspace" role="tabpanel" aria-labelledby="flow-tab-list">${_flowListHtml(flows.filter(flow => !flow.html_report), workers, catalog, runs)}</div>`;
}

window._flowBuilderDrafts = new Map();
function _flowShowView(view, payload = null) {
    const outgoing=document.getElementById('flow-builder-form');
    if(outgoing){try{const values=_flowCollectBuilder();window._flowBuilderDrafts.set(Number(outgoing.dataset.id)||'new',values);}catch(_){}}
    if(view==='builder'&&payload?.id&&payload===window._flowsState?.flows?.find(f=>f.id===payload.id)&&window._flowBuilderDrafts.has(payload.id))payload={...payload,...window._flowBuilderDrafts.get(payload.id)};
    _flowStopActivityMonitor();
    // A Remove that was cancelled on HTML Reports must not bring a later save back to that tab.
    delete window._flowsReturnView;
    const state = window._flowsState;
    state.view = view;
    const workspace = document.getElementById("flow-workspace");
    const focused = workspace.contains(document.activeElement) ? document.activeElement : null;
    const focusId = focused?.id;
    const focusKey = focused?.dataset.flowFocus;
    document.querySelectorAll(".flow-tabs button").forEach(button => {
        const active = button.dataset.flowView === view || (["builder", "source-picker"].includes(view) && button.dataset.flowView === "list");
        button.classList.toggle("active", active);
        button.setAttribute("aria-selected", active ? "true" : "false");
    });
    const selectedTab = document.querySelector('.flow-tabs button[aria-selected="true"]');
    workspace.setAttribute("aria-labelledby", selectedTab?.id || "flow-tab-list");
    if (view === "settings") {
        workspace.innerHTML = '<p role="status">Loading Flows settings…</p>';
        api('/api/system/flows').then(settings => {
            if (state.view !== 'settings' || !workspace.isConnected) return;
            workspace.innerHTML = _flowCapacityHtml(settings); bindFlowSettingsPage();
        }).catch(error => { if (workspace.isConnected) workspace.textContent = error.message; });
        return;
    }
    clearTimeout(state.htmlTimer);
    clearTimeout(state.runsTimer);
    if (view === "html") {
        workspace.innerHTML = '<p role="status">Loading HTML reports…</p>';
        _flowOpenHtmlReports().catch(error => { if (workspace.isConnected && state.view === "html") workspace.textContent = error.message; });
        return;
    }
    if (view === "catalog") workspace.innerHTML = _flowCatalogHtml(state.catalog, state.scans, state.estimates, state.workers);
    else if (view === "runs") { workspace.innerHTML = _flowRunsHtml(state.runs); state.runsTableHtml = _flowRunsTableHtml(state.runs); }
    else if (view === "source-picker") workspace.innerHTML = _flowSourcePickerHtml(state.catalog);
    else if (view === "builder") workspace.innerHTML = _flowBuilderHtml(state.catalog, payload);
    else workspace.innerHTML = _flowListHtml(state.flows.filter(flow => !flow.html_report), state.workers, state.catalog, state.activity?.active_runs || state.runs);
    _bindFlowWorkspace();
    if (view === "builder" && payload?.id && !_flowCanEdit(payload)) _flowLockBuilder(payload);
    if (view === "list") {
        const next = focusId ? document.getElementById(focusId) : focusKey ? [...workspace.querySelectorAll("[data-flow-focus]")].find(item => item.dataset.flowFocus === focusKey) : null;
        if (next) { const menu = next.closest("details"); if (menu) menu.open = true; next.focus(); }
    }
    _flowScheduleCatalogMonitor();
    if (view === "list") {
        if (state.activity) _flowPatchActivity(state.activity);
        _flowRefreshActivity();
    }
    if (view === "runs") _flowOpenRuns();
}

// One request across visits; an invalidated response can never patch a new view.
const _flowActivityPoll = { generation: 0, timer: null, inFlight: null, pending: false };

function _flowActivityVisible() {
    return currentPage === "flows" && window._flowsState?.view === "list"
        && !document.hidden && !!document.getElementById("flow-workspace");
}

function _flowStopActivityMonitor() {
    window._flowExecutionObserver?.disconnect();
    window._flowExecutionObserver = null;
    _flowActivityPoll.generation++;
    clearTimeout(_flowActivityPoll.timer);
    _flowActivityPoll.pending = false;
}

function _flowRefreshActivity() {
    const poll = _flowActivityPoll;
    clearTimeout(poll.timer);
    if (!_flowActivityVisible()) return Promise.resolve();
    if (poll.inFlight) {
        // Run/Stop or returning to the view needs a snapshot newer than the request.
        poll.pending = true;
        poll.generation++;
        return poll.inFlight;
    }
    const generation = poll.generation;
    const state = window._flowsState;
    poll.inFlight = (async () => {
        try {
            const activity = await api("/api/flows/activity");
            if (generation !== poll.generation || state !== window._flowsState || !_flowActivityVisible()) return;
            state.activity = activity;
            _flowPatchActivity(activity);
            _flowRefreshScheduledDays(state, activity.schedule_date);
            _flowFollowFlows(state, activity);
            const connection = document.getElementById("flow-activity-connection");
            if (connection) connection.textContent = "";
        } catch (_) {
            if (generation === poll.generation && state === window._flowsState && _flowActivityVisible()) {
                const connection = document.getElementById("flow-activity-connection");
                if (connection) connection.textContent = "Reconnecting…";
            }
        } finally {
            poll.inFlight = null;
            if (_flowActivityVisible()) {
                if (poll.pending) {
                    poll.pending = false;
                    _flowRefreshActivity();
                } else {
                    poll.timer = setTimeout(_flowRefreshActivity, 5000);
                }
            }
        }
    })();
    return poll.inFlight;
}

document.addEventListener("visibilitychange", () => {
    _flowStopActivityMonitor();
    if (document.hidden) return;
    _flowRefreshActivity();
    // HTML Reports and Run history stop asking while the tab is hidden, and catch up here.
    if (currentPage !== "flows") return;
    if (window._flowsState?.view === "html") _flowHtmlPoll();
    if (window._flowsState?.view === "runs") _flowRunsPoll();
});

function _flowPatchActivity(activity) {
    const latest = new Map(activity.latest_runs.map(run => [Number(run.flow_id), run]));
    const active = new Map(activity.active_runs.map(run => [Number(run.flow_id), run]));
    const flows = window._flowsState?.flows || [];
    const result = flows.length ? _flowListFilters(flows).result : "all";
    let regroup = false;
    for (const flow of flows) {
        const run = active.get(flow.id) || latest.get(flow.id);
        const before = _flowLastResult(flow);
        flow.last_status = run?.status || null;
        flow.last_run_at = run?.created_at || null;
        if (["queued", "claimed", "running"].includes(flow.last_status)) { flow.last_result = before; continue; }
        flow.last_result = flow.last_status;
        regroup ||= result !== "all" && (before === result) !== (flow.last_result === result);
    }
    // A finished run moved a Flow into or out of the Last run filter.
    if (regroup && window._flowsState.view === "list") { _flowShowView("list"); return; }
    const visible = _flowVisibleFlows();
    document.querySelectorAll(".flow-group-toggle").forEach(button => {
        const items = visible.filter(flow => _flowSourceGroup(flow) === button.dataset.group);
        const counts = [[".flow-group-active", items.filter(flow => active.has(flow.id)).length, "active runs"],
            [".flow-group-failed", items.filter(flow => flow.last_status === "failed").length, "failed"]];
        for (const [selector, count, label] of counts) {
            const node = button.querySelector(selector);
            if (node) { node.textContent = `${count} ${label}`; node.hidden = !count; }
        }
    });
    document.querySelectorAll("tr[data-flow-id]").forEach(row => {
        const flowId = Number(row.dataset.flowId);
        const run = active.get(flowId);
        _flowPatchRowProgress(row.querySelector(".flow-row-progress"), run);
        const last = row.querySelector(".flow-last-run");
        const html = _flowLastRunHtml(run || latest.get(flowId));
        if (last.innerHTML !== html) last.innerHTML = html;
        const start = row.querySelector(".flow-run");
        const stop = row.querySelector(".flow-stop");
        start.textContent = run?.status === "queued" ? "Start now" : run ? "Running" : (start.dataset.idleLabel || "Run");
        if (!start.dataset.busy) start.disabled = !!run && run.status !== "queued";
        stop.hidden = !run;
        if (!stop.dataset.busy) stop.disabled = false;
    });
    _flowSyncExecutionRows(active);
    const workers = document.getElementById("flow-worker-count");
    if (workers) workers.textContent = `${activity.workers.online} online worker${activity.workers.online === 1 ? "" : "s"}`;
}

// True while redrawing the list would take something out of the person's hands.
function _flowListInUse() {
    const workspace = document.getElementById("flow-workspace"), active = document.activeElement;
    if (!workspace) return true;
    if (document.querySelector(".task-modal-overlay")) return true;
    if (workspace.querySelector("details.flow-row-menu[open]")) return true;
    return workspace.contains(active) && ["SELECT", "INPUT", "TEXTAREA"].includes(active.tagName);
}

// The activity snapshot moves runs; the Flows themselves (name, schedule, owner, switch, a
// Flow added or deleted on another computer) are asked for again when a run ends or the set
// of Flows changes, and the list is redrawn only if it would read differently and nobody is
// using it. A change being saved from this page is never overwritten by an older answer.
function _flowFollowFlows(state, activity) {
    if (!Array.isArray(activity.latest_runs)) return;
    const ended = run => run.id && !["queued", "claimed", "running"].includes(run.status) ? run.id : null;
    const signature = JSON.stringify(activity.latest_runs.map(run => [run.flow_id, run.flow_name, ended(run)]));
    if (state.flowsSignature === undefined) { state.flowsSignature = signature; return; }
    const draw = () => {
        if (state.view !== "list" || _flowListInUse()) return;
        state.flowsStale = false;
        _flowShowView("list");
    };
    if (signature === state.flowsSignature || state.flowsReload || state.flowWrites) {
        if (state.flowsStale) draw();
        return;
    }
    const edits = state.flowEdits || 0;
    state.flowsReload = api("/api/flows").then(fresh => {
        if (state !== window._flowsState || state.view !== "list" || state.flowWrites || edits !== (state.flowEdits || 0)) return;
        const html = () => _flowListHtml(state.flows.filter(flow => !flow.html_report), state.workers, state.catalog, state.activity?.active_runs || state.runs);
        const before = html();
        const known = new Map(state.flows.map(flow => [flow.id, flow]));
        state.flows = fresh.map(item => {
            const flow = known.get(item.id);
            if (!flow) return item;
            // The run fields stay as the activity snapshot left them: it is the newer of the two.
            const {last_status, last_run_at, last_result} = flow;
            return Object.assign(flow, item, {last_status, last_run_at, last_result});
        });
        state.flowsSignature = signature;
        if (html() !== before) { state.flowsStale = true; draw(); }
    }).catch(() => {}).finally(() => { state.flowsReload = null; });
}

// A change to one Flow made from the list. While it is being saved, and for any list that
// was asked for before it answered, the list is not replaced from the server.
async function _flowWrite(state, request) {
    state.flowWrites = (state.flowWrites || 0) + 1;
    try { return await request(); }
    finally { state.flowWrites--; state.flowEdits = (state.flowEdits || 0) + 1; }
}

// Scheduled days count from the Dubai date the Flows were loaded; reload them once it moves on.
function _flowRefreshScheduledDays(state, date) {
    if (!date || state.scheduledDaysReload) return;
    const loaded = state.scheduledDaysFrom ?? state.flows?.find(flow => flow.scheduled_days_from)?.scheduled_days_from;
    if (!loaded || loaded === date) return;
    state.scheduledDaysReload = api("/api/flows").then(flows => {
        const fresh = new Map(flows.map(flow => [flow.id, flow]));
        for (const flow of state.flows) {
            const item = fresh.get(flow.id);
            if (item) Object.assign(flow, {scheduled_days_from: item.scheduled_days_from, scheduled_day_offsets: item.scheduled_day_offsets});
        }
        state.scheduledDaysFrom = flows.find(flow => flow.scheduled_days_from)?.scheduled_days_from || date;
        if (state === window._flowsState && state.view === "list" && _flowListFilters(state.flows).schedule !== "all") _flowShowView("list");
    }).catch(() => {}).finally(() => { state.scheduledDaysReload = null; });
}

function _flowScheduleCatalogMonitor() {
    clearTimeout(window._flowCatalogMonitorTimer);
    const state = window._flowsState;
    const active = state?.view === "catalog" && state.scans.some(scan => ["queued", "claimed", "running"].includes(scan.status));
    if (!active) return;
    window._flowCatalogMonitorTimer = setTimeout(async () => {
        if (window._flowsState?.view !== "catalog") return;
        try {
            const [catalog, scans, workers, estimates] = await Promise.all([
                api("/api/flows/catalog"), api("/api/flows/scans"), api("/api/flows/workers"), api("/api/flows/estimates"),
            ]);
            let scanEvents = window._flowsState.scanEvents || [];
            if (scans[0]) {
                try { scanEvents = (await api(`/api/flows/scans/${scans[0].id}/events`)).events || []; } catch (_) {}
            }
            Object.assign(window._flowsState, { catalog, scans, workers, estimates, scanEvents });
            const workspace = document.getElementById("flow-workspace");
            if (!workspace || window._flowsState.view !== "catalog") return;
            workspace.innerHTML = _flowCatalogHtml(catalog, scans, estimates, workers);
            _bindFlowWorkspace();
            _flowScheduleCatalogMonitor();
        } catch (_) {
            _flowScheduleCatalogMonitor();
        }
    }, 5000);
}

function _flowBindDialog(overlay, restoreFocus) {
    const close = () => { overlay.remove(); restoreFocus?.focus?.(); };
    overlay.querySelector(".flow-dialog-cancel").onclick = close;
    overlay.addEventListener("keydown", event => {
        if (event.key === "Escape") { event.preventDefault(); close(); return; }
        if (event.key !== "Tab") return;
        const focusable = [...overlay.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')]
            .filter(element => !element.hidden && element.offsetParent !== null);
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    });
    overlay.querySelector("input, select, button")?.focus();
    return close;
}

function _flowDeleteDialog(flow) {
    const restoreFocus = document.activeElement;
    const runs = (window._flowsState?.activity?.active_runs || window._flowsState?.runs || []).filter(run => Number(run.flow_id) === Number(flow.id));
    const activeRun = runs.find(run => ["queued", "claimed", "running"].includes(run.status));
    const blockedReason = activeRun
        ? `Stop active run #${activeRun.id} before this flow can be deleted.`
        : "";
    const overlay = document.createElement("div");
    overlay.className = "task-modal-overlay";
    overlay.innerHTML = `<div class="task-modal flow-delete-dialog" role="dialog" aria-modal="true" aria-labelledby="flow-delete-title">
        <h2 id="flow-delete-title">Delete "${esc(flow.name)}"?</h2>
        <div class="flow-delete-warning" role="note"><strong>This cannot be undone.</strong><span>The flow configuration and all recorded run history will be permanently deleted. Downloaded files and transformation scripts will stay on disk.</span></div>
        ${blockedReason ? `<p class="flow-delete-blocked">${esc(blockedReason)}</p>` : ""}
        ${flow.enabled && !activeRun ? '<p class="flow-delete-pause-note">This flow is active. Metronome will pause it immediately before deletion.</p>' : ""}
        <form id="flow-delete-form">
            <label for="flow-delete-confirmation">Type <strong>${esc(flow.name)}</strong> to confirm</label>
            <input id="flow-delete-confirmation" autocomplete="off" spellcheck="false" aria-describedby="flow-delete-match">
            <small id="flow-delete-match" class="flow-delete-match">The name must match exactly.</small>
            <div class="flow-form-error" role="alert"></div>
            <div class="task-modal-actions"><button type="button" class="flow-dialog-cancel">Cancel</button><button type="submit" class="btn-danger" disabled>Permanently delete flow</button></div>
        </form>
    </div>`;
    document.body.appendChild(overlay);
    const close = _flowBindDialog(overlay, restoreFocus);
    const form = overlay.querySelector("#flow-delete-form");
    const input = overlay.querySelector("#flow-delete-confirmation");
    const submit = form.querySelector('button[type="submit"]');
    input?.addEventListener("input", () => {
        submit.disabled = Boolean(blockedReason) || input.value !== flow.name;
    });
    form.onsubmit = async event => {
        event.preventDefault();
        if (submit.disabled || input.value !== flow.name) return;
        submit.disabled = true;
        input.disabled = true;
        const error = overlay.querySelector(".flow-form-error");
        error.textContent = "";
        try {
            if (flow.enabled) {
                await apiPatch(`/api/flows/${flow.id}/enabled`, { enabled: false });
                flow.enabled = false;
            }
            const result = await apiDelete(`/api/flows/${flow.id}`, { confirmation: input.value });
            close();
            await navigate("flows");
            toast(`Flow deleted. ${result.deleted_runs} run${result.deleted_runs === 1 ? "" : "s"} removed; files on disk were kept.`);
        } catch (err) {
            error.textContent = "Flow not deleted: " + err.message;
            input.disabled = false;
            submit.disabled = Boolean(blockedReason) || input.value !== flow.name;
            input.focus();
        }
    };
}

function _flowSiteDialog(site = null) {
    const restoreFocus = document.activeElement;
    const overlay = document.createElement("div");
    overlay.className = "task-modal-overlay";
    overlay.innerHTML = `<div class="task-modal flow-dialog" role="dialog" aria-modal="true" aria-labelledby="flow-site-title"><h2 id="flow-site-title">${site ? "Edit" : "Add"} website</h2><form id="flow-site-form"><label>Website type<select id="flow-site-adapter"><option value="asap_portal" ${site?.adapter === "asap_portal" ? "selected" : ""}>ASAP</option><option value="gscm_portal" ${site?.adapter === "gscm_portal" ? "selected" : ""}>GSCM</option><option value="web_export" ${!["asap_portal", "gscm_portal"].includes(site?.adapter) ? "selected" : ""}>Other report portal</option></select></label><label>Name<input id="flow-site-name" required value="${esc(site?.name || "")}" placeholder="ASAP"></label><label>Portal URL<input id="flow-site-auth" type="url" value="${esc(site?.auth_url || "")}" placeholder="https://portal.example.com/login"></label><label>Base URL<input id="flow-site-base" type="url" value="${esc(site?.base_url || "")}"></label><div id="flow-site-credentials" ${site?.adapter === "gscm_portal" ? "hidden" : ""}><div class="flow-dialog-rule"></div><h3>Automatic sign-in</h3><p class="flow-dialog-help">${site?.credentials_configured ? "An encrypted BI-desktop credential is configured. Leave these blank to keep it." : "Store the ASAP credential once. Windows encrypts it for this BI-desktop account; Metronome never returns it or stores it in GitHub."}</p><label>ASAP user ID<input id="flow-site-username" autocomplete="off" value=""></label><label>ASAP password<input id="flow-site-password" type="password" autocomplete="new-password" value=""></label></div><p id="flow-site-sso-help" class="flow-dialog-help" ${site?.adapter === "gscm_portal" ? "" : "hidden"}>GSCM has no stored credential. Its session lives in the automation browser profile: rerun setup.ps1, or the worker's --authenticate-url bootstrap, and complete Samsung SSO once in the visible window.</p><div class="flow-dialog-rule"></div><h3>Automatic discovery</h3><p class="flow-dialog-help">${site?.adapter === "gscm_portal" ? "A weekly BI-desktop scan reads the bookmarks saved on the GSCM home screen. Missing bookmarks are marked stale, never deleted." : "A weekly BI-desktop scan detects every visible ASAP menu, report, filter, and option. Missing entries are marked stale, never deleted."}</p><div class="flow-form-grid"><label>Weekend day<select id="flow-site-scan-day">${_FLOW_WEEKDAYS.map(day => `<option value="${day}" ${day === (site?.discovery_weekday || "saturday") ? "selected" : ""}>${day[0].toUpperCase() + day.slice(1)}</option>`).join("")}</select></label><label>Scan time<input id="flow-site-scan-time" type="time" value="${esc(site?.discovery_time || "06:00")}"></label></div><label class="flow-check"><input id="flow-site-discovery" type="checkbox" ${site?.discovery_enabled !== false ? "checked" : ""}><span>Run discovery weekly</span></label><label class="flow-check"><input id="flow-site-enabled" type="checkbox" ${site?.enabled !== false ? "checked" : ""}><span>Website enabled</span></label><div class="flow-form-error" role="alert"></div><div class="flow-builder-actions"><button type="button" class="btn-secondary flow-dialog-cancel">Cancel</button><button type="submit" class="btn-primary">Save website</button></div></form></div>`;
    document.body.appendChild(overlay);
    const close = _flowBindDialog(overlay, restoreFocus);
    overlay.querySelector("#flow-site-adapter").addEventListener("change", event => {
        // GSCM signs in through the automation browser profile, so it has no
        // credential fields to show.
        const gscm = event.target.value === "gscm_portal";
        overlay.querySelector("#flow-site-credentials").hidden = gscm;
        overlay.querySelector("#flow-site-sso-help").hidden = !gscm;
    });
    overlay.querySelector("form").onsubmit = async event => {
        event.preventDefault();
        const submit = event.currentTarget.querySelector('button[type="submit"]');
        const error = overlay.querySelector(".flow-form-error");
        submit.disabled = true;
        error.textContent = "";
        const body = { name: $("#flow-site-name").value.trim(), adapter: $("#flow-site-adapter").value, auth_url: $("#flow-site-auth").value.trim() || null, base_url: $("#flow-site-base").value.trim() || null, discovery_enabled: $("#flow-site-discovery").checked, discovery_interval_hours: 168, discovery_scope: ["*"], discovery_weekday: $("#flow-site-scan-day").value, discovery_time: $("#flow-site-scan-time").value, enabled: $("#flow-site-enabled").checked };
        try {
            const saved = await (site ? apiPut(`/api/flows/sites/${site.id}`, body) : apiPostJson("/api/flows/sites", body));
            const username = $("#flow-site-username").value;
            const password = $("#flow-site-password").value;
            // Only ASAP stores a credential locally; GSCM signs in through the
            // browser profile, so there is nothing to post for it.
            if (body.adapter === "asap_portal" && (username || password)) {
                if (!username || !password) throw new Error("Enter both the ASAP user ID and password.");
                await apiPostJson(`/api/flows/sites/${saved.id}/credentials`, { username, password });
            }
            close(); await navigate("flows"); toast("Website saved");
        }
        catch (err) { error.textContent = "Website not saved: " + err.message; submit.disabled = false; }
    };
}

window._flowRecordingSelections = new Map();
window._flowUntestedRecordingSelections = new Map();
window._flowAcceptRecording = (id, revision) => {
    window._flowRecordingSelections.set(id, revision);
    window._flowUntestedRecordingSelections.delete(id);
};
function _flowCollectBuilder() {
    const form = $("#flow-builder-form");
    const scheduleType = $("#flow-schedule-type").value;
    const transformEnabled = $("#flow-transform-enabled")?.checked || false;
    const sqlEnabled = $("#flow-sql-enabled")?.checked || false;
    const existing = window._flowsState?.flows?.find(flow => flow.id === Number(form?.dataset.id));
    const flowEnabled = scheduleType === "manual" ? false : (existing?.enabled || false);
    const sqlTargetUnchanged = Boolean(existing)
        && existing.sql_database === ($("#flow-sql-database")?.value || null)
        && existing.sql_schema === ($("#flow-sql-schema")?.value || null)
        && existing.sql_table === ($("#flow-sql-table")?.value || null);
    const shared = {
        name: $("#flow-name").value.trim(), enabled: flowEnabled,
        target_folder: $("#flow-target-folder")?.value.trim() || null,
        output_mode: $("#flow-output-mode")?.value || "run_folders",
        schedule_type: scheduleType,
        schedule_time: scheduleType === "manual" ? null : $("#flow-schedule-time").value,
        schedule_days: scheduleType === "weekly" ? [...document.querySelectorAll(".flow-weekdays input:checked")].map(input => input.value) : [],
        schedule_day: scheduleType === "monthly" ? Number($("#flow-schedule-day").value) : null,
        additional_triggers: scheduleType === "manual" ? [] : _flowReadTriggers(document),
        transform_enabled: transformEnabled,
        transform_script_path: transformEnabled ? $("#flow-transform-script").value.trim() : null,
        sql_handoff_enabled: sqlEnabled,
        sql_assign_owner: $("#flow-sql-assign-owner")?.checked ?? true,
        sql_mode: sqlEnabled ? $("#flow-sql-mode").value : null,
        sql_uppercase: sqlEnabled ? ($("#flow-sql-uppercase")?.checked || false) : false,
        sql_database: sqlEnabled ? $("#flow-sql-database").value : null,
        sql_schema: sqlEnabled ? $("#flow-sql-schema").value : null,
        sql_table: sqlEnabled ? $("#flow-sql-table").value : null,
        sql_target_source_id: sqlEnabled
            ? (Number($("#flow-sql-target-source")?.value)
                || (sqlTargetUnchanged ? existing?.sql_target_source_id : null)
                || null)
            : null,
        post_sql_refresh: sqlEnabled ? _flowViewRefreshRead() : { mode: "off", views: [] },
        email_delivery: _flowEmailRead(),
        excel_worksheets: _flowExcelRead(),
        owner_person_id: Number($("#flow-owner")?.value) || null,
    };
    if (form?.dataset.sourceType === "file") {
        const path = $("#flow-local-file-path").value.trim();
        const csv = path.toLowerCase().endsWith(".csv");
        return {
            ...shared, source_type: "file",
            local_file_path: path,
            local_file_worksheet: !csv && shared.excel_worksheets?.mode === "single" ? shared.excel_worksheets.names[0] : null,
            target_folder: null, output_mode: "private_snapshot",
            outlook_subject_contains: null,
            site_id: null, report_id: null, export_views: [], download_links: [], selections: {},
            download_mode: "single", period_strategy: "none", window_weeks: null,
            file_format: "auto", browser_mode: "headless", start_week: null, end_week: null,
            asap_download_type: null, export_report_title: null, export_filter_details: null,
            filename_template: null,
        };
    }
    if (form?.dataset.sourceType === "python") {
        const runOnly = document.querySelector('input[name="flow-python-mode"]:checked')?.value === "run";
        const format = runOnly || sqlEnabled ? "csv" : (String($("#flow-file-format")?.value || "csv").trim().toLowerCase() === "xlsx" ? "xlsx" : "csv");
        const filename = ($("#flow-filename")?.value || "").trim() || `{flow}.${format}`;
        // Paths, arguments and values travel together: a row whose path is blank is dropped from all three lists.
        const argumentInputs = [...document.querySelectorAll(".flow-python-script-arguments")];
        const valueInputs = [...document.querySelectorAll(".flow-python-script-values")];
        const scriptRows = [...document.querySelectorAll(".flow-python-script-path")]
            .map((input, index) => ({path: String(input.value || "").trim(), arguments: String(argumentInputs[index]?.value || "").trim(), values: _flowPythonValuesList(valueInputs[index]?.value)}))
            .filter(row => row.path);
        return {
            ...shared, source_type: "python",
            python_scripts: scriptRows.map(row => row.path),
            python_script_arguments: scriptRows.map(row => row.arguments),
            python_script_values: scriptRows.map(row => row.values),
            python_run_mode: runOnly ? "run" : "outputs",
            python_interpreter: ($("#flow-python-interpreter")?.value || "").trim() || null,
            python_timeout_minutes: Number($("#flow-python-timeout")?.value || 60),
            file_format: format,
            filename_template: runOnly ? "run-only.csv" : sqlEnabled ? filename.replace(/\.xlsx$/i, ".csv") : filename,
            output_mode: runOnly || sqlEnabled ? "run_folders" : ($("#flow-output-mode")?.value || "run_folders"),
            sql_handoff_enabled: runOnly ? false : sqlEnabled,
            email_delivery: runOnly ? {enabled: false, recipients: []} : shared.email_delivery,
            post_sql_refresh: runOnly ? {mode: "off", views: []} : shared.post_sql_refresh,
            transform_enabled: false, transform_script_path: null,
            outlook_subject_contains: null, local_file_path: null, local_file_worksheet: null, excel_worksheets: null,
            site_id: null, report_id: null, export_views: [], download_links: [], selections: {},
            download_mode: "single", period_strategy: "none", window_weeks: null,
            browser_mode: "headless", start_week: null, end_week: null,
            asap_download_type: null, export_report_title: null, export_filter_details: null,
            target_folder: null,
        };
    }
    if (form?.dataset.sourceType === "outlook") {
        return {
            ...shared, source_type: "outlook",
            outlook_subject_contains: $("#flow-outlook-subject").value.trim(),
            local_file_path: null, local_file_worksheet: null,
            site_id: null, report_id: null, export_views: [], download_links: [], selections: {},
            download_mode: "single", period_strategy: "none", window_weeks: null,
            file_format: "auto", browser_mode: "headless", start_week: null, end_week: null,
            asap_download_type: null, export_report_title: null, export_filter_details: null,
            filename_template: null,
        };
    }
    const selections = {};
    document.querySelectorAll("[data-flow-filter]").forEach(control => {
        selections[control.dataset.flowFilter] = control.multiple ? [...control.selectedOptions].map(option => option.value) : control.value;
    });
    const periodStrategy = $("#flow-execution-method")?.value === "recorded" ? "none" : $("#flow-period-strategy").value;
    const downloadMode = $("#flow-execution-method")?.value === "recorded" ? "single" : $("#flow-download-mode").value;
    const selectedSiteId = Number($("#flow-site").value);
    const isAsap = _flowSiteIsAsap(window._flowsState.catalog, selectedSiteId);
    const downloadValue = $("#flow-file-format").value;
    const downloadSpec = (window._flowsState.catalog.asap_download_types || [])
        .find(item => item.key === downloadValue);
    const titleControl = $("#flow-export-report-title");
    const filterDetailsControl = $("#flow-export-filter-details");
    return {
        ...shared, recording_revision_id: $('#flow-execution-method')?.value === 'recorded' ? window._flowRecordingSelections?.get(Number(form.dataset.id)) || undefined : undefined, execution_method: $("#flow-execution-method")?.value || "catalog", source_type: "portal", outlook_subject_contains: null,
        local_file_path: null, local_file_worksheet: null,
        site_id: Number($("#flow-site").value), report_id: $('#flow-execution-method')?.value === 'recorded'
            ? (existing?.site_id === Number($('#flow-site').value) ? existing.report_id : null)
            : Number($("#flow-report").value),
        export_views: [...document.querySelectorAll("[data-flow-export-view]:checked")].map(input => input.value),
        download_links: [...document.querySelectorAll("[data-flow-download-link]:checked")].map(input => input.value),
        selections, download_mode: downloadMode, period_strategy: periodStrategy,
        window_weeks: periodStrategy !== "none" && (periodStrategy === "rolling" || downloadMode === "one_per_period") ? Number($("#flow-window-weeks").value) : null,
        file_format: isAsap ? (downloadSpec?.file_format || "xlsx") : downloadValue,
        asap_download_type: isAsap ? downloadValue : null,
        export_report_title: isAsap
            ? (titleControl?.disabled || titleControl?.dataset.inherit === "true" ? null : Boolean(titleControl?.checked)) : null,
        export_filter_details: isAsap
            ? (filterDetailsControl?.disabled || filterDetailsControl?.dataset.inherit === "true" ? null : Boolean(filterDetailsControl?.checked)) : null,
        browser_mode: $("#flow-browser-mode").value,
        download_parallelism: Number($("#flow-download-parallelism")?.value || 1),
        excel_trim: $("#flow-excel-trim")?.value || "none",
        start_week: periodStrategy === "none" ? null : ($("#flow-start-week").value || null),
        end_week: periodStrategy === "fixed" ? ($("#flow-end-week").value || null) : null,
        filename_template: $("#flow-filename").value.trim(),
    };
}

/** The rows under More triggers, in order; the schedule above is trigger 1. */
function _flowReadTriggers(root) {
    return [...root.querySelectorAll(".flow-trigger")].map(row => {
        const type = row.querySelector(".flow-trigger-type").value;
        return {
            type,
            time: row.querySelector(".flow-trigger-time").value,
            days: type === "weekly" ? [...row.querySelectorAll(".flow-trigger-weekdays input:checked")].map(input => input.value) : [],
            day: type === "monthly" ? Number(row.querySelector(".flow-trigger-day").value) : null,
        };
    });
}

function _flowExcelRead() {
    const enabled = $('#flow-excel-enabled');
    if (!enabled?.checked || enabled.disabled) return null;
    return {
        mode: $('input[name="flow-excel-mode"]:checked')?.value || 'append',
        names: ($('#flow-excel-names')?.value || '').split(/\r?\n/).filter(name => name.trim().length > 0),
    };
}

function _flowExcelValidate(form) {
    const config = _flowExcelRead();
    if (!config) return;
    const message = !config.names.length ? 'Enter the worksheet names to load.'
        : new Set(config.names).size !== config.names.length ? 'Each worksheet name must appear only once.'
        : config.mode === 'single' && config.names.length !== 1 ? 'Enter exactly one worksheet name, or choose Append named worksheets.'
        : config.mode === 'append' && config.names.length < 2 ? 'Enter at least two worksheet names, or choose Load one named worksheet.' : '';
    if (message) {
        form.querySelector('#flow-excel-error').textContent = message;
        const names = form.querySelector('#flow-excel-names');
        names.setAttribute('aria-invalid', 'true');
        _flowRevealStep(form, names);
        names.focus();
        throw new Error(message);
    }
}

function _flowViewRefreshRead() {
    const fieldset = $("#flow-view-refresh");
    if (!fieldset) return { mode: "off", views: [] };
    const mode = fieldset.querySelector('input[name="flow-view-refresh-mode"]:checked')?.value || "off";
    let views = [];
    try { views = JSON.parse(fieldset.dataset.views || "[]"); } catch (_) { views = []; }
    return { mode, views: mode === "manual" ? views : [] };
}

function _flowEmailRecipients(value) {
    return String(value || "").split(/[;,\n]/).map(part => part.trim()).filter(Boolean);
}

function _flowEmailRead() {
    const enabled = $("#flow-email-enabled")?.checked || false;
    if (!enabled) return { enabled: false, recipients: [], subject: null };
    return {
        enabled: true,
        recipients: _flowEmailRecipients($("#flow-email-recipients")?.value),
        subject: ($("#flow-email-subject")?.value || "").trim() || null,
    };
}

function _pipelineDuration(seconds) {
    const minutes = Math.max(1, Math.round(Number(seconds || 0) / 60));
    return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
}

function _pipelineFlowTargetLabel(flow) {
    const target = flow?.target || {};
    if (flow?.target_kind === "file") {
        return target.path || target.filename || "File output";
    }
    return [target.database, target.schema, target.table].filter(Boolean).join(".")
        || "PostgreSQL output";
}

function _openPipelinePreview(plan, onConfirm) {
    const restoreFocus = document.activeElement;
    const overlay = document.createElement("div");
    overlay.className = "task-modal-overlay";
    const blockers = plan.blockers || [];
    const warnings = plan.warnings || [];
    const recipient = plan.recipient;
    const flowDiagnostics = _flowDiagnosticsHtml(plan);
    overlay.innerHTML = `
        <div class="task-modal pipeline-preview" role="dialog" aria-modal="true" aria-labelledby="pipeline-preview-title">
            <h2 id="pipeline-preview-title">Refresh full pipeline</h2>
            <p class="pipeline-preview-lead">${esc(plan.report.name)} will run in strict order. A failed or uncertain data stage stops everything downstream.</p>
            <dl class="pipeline-preview-summary">
                <div><dt>Recipient</dt><dd>${recipient ? `${esc(recipient.name)} · ${esc(recipient.email)}<small>${esc(recipient.reason)}</small>` : "Unavailable"}</dd></div>
                <div><dt>Power BI</dt><dd>${esc(plan.powerbi?.workspace_name || "Unavailable")}<small>${esc(plan.powerbi?.dataset_id || "Dataset unresolved")}</small></dd></div>
                <div><dt>Estimate</dt><dd>${esc(_pipelineDuration(plan.estimated_duration_seconds))}<small>Based on conservative stage defaults</small></dd></div>
            </dl>
            ${flowDiagnostics}
            <section><h3>1. Flows (${plan.flows.length})</h3>${plan.flows.length ? `<ol>${plan.flows.map(flow => `<li><strong>${esc(flow.name)}</strong><span>${esc(flow.browser_mode)} · ${esc(_pipelineFlowTargetLabel(flow))}</span></li>`).join("")}</ol>` : '<p class="pipeline-empty">No automatically connected upstream Flows.</p>'}</section>
            <section><h3>2. Materialized views (${plan.materialized_views.length})</h3>${plan.materialized_views.length ? `<ol>${plan.materialized_views.map(mv => `<li><strong>${esc(mv.database)}.${esc(mv.schema)}.${esc(mv.relation)}</strong><span>commits before the next MV · exact row count after commit</span></li>`).join("")}</ol>` : '<p class="pipeline-empty">No materialized views in the report closure.</p>'}</section>
            <section><h3>Worker readiness</h3>${plan.worker_readiness.length ? `<ul>${plan.worker_readiness.map(worker => `<li class="${worker.ready ? "pipeline-ready" : "pipeline-warning"}"><strong>${esc(worker.mode)}</strong><span>${worker.ready ? `ready · heartbeat ${esc(formatDate(worker.last_seen_at))}` : "will be started; must register within 60 seconds"}</span></li>`).join("")}</ul>` : '<p class="pipeline-empty">No Flow workers are required.</p>'}</section>
            ${warnings.length ? `<div class="pipeline-message pipeline-warning"><strong>Warnings</strong><ul>${warnings.map(item => `<li>${esc(item)}</li>`).join("")}</ul></div>` : ""}
            ${blockers.length ? `<div class="pipeline-message pipeline-blocked"><strong>Cannot run</strong><ul>${blockers.map(item => `<li>${esc(item)}</li>`).join("")}</ul></div>` : ""}
            <p class="pipeline-token-note">This preview expires at ${esc(formatDate(plan.expires_at))}. Configuration changes invalidate it.</p>
            <div class="flow-builder-actions"><button type="button" class="btn-secondary pipeline-cancel">Cancel</button><button type="button" class="btn-primary pipeline-confirm" ${blockers.length ? "disabled" : ""}>Start full refresh</button></div>
        </div>`;
    document.body.appendChild(overlay);
    const close = () => { overlay.remove(); restoreFocus?.focus?.(); };
    _bindLineageFlowDiagnosticActions(overlay, plan, { afterRecheck: close });
    overlay.querySelector(".pipeline-cancel").addEventListener("click", close);
    overlay.addEventListener("click", event => { if (event.target === overlay) close(); });
    overlay.querySelector(".pipeline-confirm").addEventListener("click", async event => {
        const button = event.currentTarget;
        button.disabled = true;
        button.textContent = "Starting...";
        try { await onConfirm(); close(); }
        catch (err) { button.disabled = false; button.textContent = "Start full refresh"; toast("Full refresh was not started: " + err.message); }
    });
    overlay.querySelector(".pipeline-cancel").focus();
}

function _renderPipelineRunStatus(run, expectedReportId = null) {
    const panel = document.getElementById("lineage-pipeline-status");
    const selectedReportId = Number(document.getElementById("lineage-report-select")?.value);
    if (!panel
            || (expectedReportId && selectedReportId !== Number(expectedReportId))
            || (expectedReportId && Number(run.report_id) !== Number(expectedReportId))) return false;
    const terminal = ["succeeded", "failed"].includes(run.status);
    panel.hidden = false;
    panel.className = `pipeline-run-status pipeline-run-${esc(run.status)}`;
    panel.innerHTML = `
        <div class="pipeline-run-title"><strong>Full-pipeline run #${esc(run.id)}</strong><span class="badge ${run.status === "succeeded" ? "badge-green" : run.status === "failed" ? "badge-red" : "badge-blue"}">${esc(run.status.replaceAll("_", " "))}</span><button class="btn-sm btn-outline" data-ai-pipeline-investigate="${esc(run.id)}">Investigate</button></div>
        <div class="pipeline-step-strip">${(run.steps || []).map(step => `<span class="pipeline-step pipeline-step-${esc(step.status)}"><b>${esc(step.step_type)}</b>${esc(step.entity_name || "")} · ${esc(step.status)}</span>`).join("")}</div>
        ${run.requires_inspection ? '<p class="pipeline-message pipeline-warning"><strong>Manual inspection required.</strong> Do not replay an unknown external outcome.</p>' : ""}
        ${run.error ? `<p>${esc(run.error)}</p>` : ""}
        <small>Summary: ${esc((run.notification_status || "pending").replaceAll("_", " "))}${run.notification_status === "not_sent" && run.notification_error ? ` · ${esc(run.notification_error)}` : ""}${terminal && ["unknown", "failed", "not_sent"].includes(run.notification_status) ? ` · <button class="btn-link" data-pipeline-resend="${run.id}">resend</button>` : ""}</small>
        ${(run.recent_runs || []).length > 1 ? `<details class="pipeline-history"><summary>Recent full-pipeline runs</summary>${run.recent_runs.map(item => `<span><b>#${item.id}</b> ${esc(item.status)} · ${esc(formatDate(item.created_at))}${item.error ? ` · ${esc(item.error)}` : ""}</span>`).join("")}</details>` : ""}`;
    panel.querySelector("[data-pipeline-resend]")?.addEventListener("click", async event => {
        event.currentTarget.disabled = true;
        try { await apiPost(`/api/pipelines/runs/${run.id}/resend-summary`); toast("Pipeline summary queued for submission."); }
        catch (err) { toast("Summary was not queued: " + err.message); event.currentTarget.disabled = false; }
    });
    panel.querySelector("[data-ai-pipeline-investigate]")?.addEventListener("click", () => {
        openAIInvestigator(
            { type: "pipeline_run", id: Number(run.id) },
            "Explain what happened in this Pipeline run, what completed, and the safest next step."
        );
    });
    return true;
}

function _pollPipelineRun(runId, expectedReportId) {
    if (window._pipelineRunTimer) clearTimeout(window._pipelineRunTimer);
    const poll = async () => {
        const selectedReportId = Number(document.getElementById("lineage-report-select")?.value);
        if (!document.getElementById("lineage-pipeline-status")
                || selectedReportId !== Number(expectedReportId)) return;
        try {
            const run = await api(`/api/pipelines/runs/${runId}`);
            if (Number(run.report_id) !== Number(expectedReportId)
                    || Number(document.getElementById("lineage-report-select")?.value) !== Number(expectedReportId)) return;
            _renderPipelineRunStatus(run, expectedReportId);
            if (!["succeeded", "failed"].includes(run.status) || ["pending", "pending_receipt"].includes(run.notification_status)) {
                window._pipelineRunTimer = setTimeout(poll, 5000);
            }
        } catch (_) {
            if (Number(document.getElementById("lineage-report-select")?.value) === Number(expectedReportId)) {
                window._pipelineRunTimer = setTimeout(poll, 10000);
            }
        }
    };
    poll();
}

function _flowStepSummary(form, key) {
    const control = id => form.querySelector(`#${id}`);
    const value = id => control(id)?.value || "";
    const label = id => control(id)?.selectedOptions?.[0]?.textContent || value(id);
    if (key === "source") return value("flow-name") || "Name this flow";
    if (key === "download") return [label("flow-file-format"), label("flow-period-strategy")].filter(Boolean).join(" · ");
    if (key === "destination") return form.dataset.sourceType === "file" ? "Private snapshots · source unchanged" : label("flow-output-mode") || "Managed Downloads folder";
    if (key === "after") { const refresh = control("flow-sql-enabled")?.checked ? _flowViewRefreshRead() : null; return `${control("flow-transform-enabled")?.checked ? "Transform enabled" : "No transformation"} · ${control("flow-sql-enabled")?.checked ? [value("flow-sql-database"), value("flow-sql-schema"), value("flow-sql-table")].filter(Boolean).join(".") : "No SQL handoff"}${refresh && refresh.mode !== "off" ? ` · refresh views: ${refresh.mode === "manual" ? `${refresh.views.length} chosen` : "automatic"}` : ""}${control("flow-email-enabled")?.checked ? ` · email: ${_flowEmailRecipients(value("flow-email-recipients")).length} recipient(s)` : ""}`; }
    return [label("flow-schedule-type"), value("flow-schedule-type") !== "manual" ? value("flow-schedule-time") : "", label("flow-owner") || control("flow-owner-name")?.textContent].filter(Boolean).join(" · ");
}

function _flowRevealStep(form, target) {
    const selected = target?.closest(".flow-step");
    if (!selected) return;
    for (const step of form.querySelectorAll(".flow-step")) {
        const open = step === selected;
        step.querySelector(".flow-step-body").hidden = !open;
        step.querySelector(".flow-step-toggle").setAttribute("aria-expanded", String(open));
    }
}

function _flowRevealServerError(form, error) {
    const ids = {name: "flow-name", python_scripts: "flow-python-script-1", python_script_arguments: "flow-python-arguments-1", python_script_values: "flow-python-values-1", local_file_path: "flow-local-file-path", local_file_worksheet: "flow-local-file-worksheet", outlook_subject_contains: "flow-outlook-subject", site_id: "flow-site", report_id: "flow-report", target_folder: "flow-target-folder", filename_template: "flow-filename", transform_script_path: "flow-transform-script", schedule_type: "flow-schedule-type", schedule_time: "flow-schedule-time", schedule_days: "flow-schedule-type", schedule_day: "flow-schedule-day", owner_person_id: "flow-owner", sql_table: "flow-sql-table", sql_schema: "flow-sql-schema", sql_database: "flow-sql-database", sql_mode: "flow-sql-mode", start_week: "flow-start-week", end_week: "flow-end-week", period_strategy: "flow-period-strategy", file_format: "flow-file-format", email_delivery: "flow-email-recipients"};
    for (const item of error.validation || []) {
        ids.excel_worksheets = 'flow-excel-names';
        ids.local_file_worksheet = 'flow-excel-names';
        ids.additional_triggers = 'flow-trigger-add';
        const field = item.loc?.find(part => ids[part]);
        // "Trigger 3: ..." focuses that row; trigger 1 is the schedule above.
        const trigger = field === 'additional_triggers' && /Trigger (\d+)/.exec(item.msg || '')?.[1];
        const input = (trigger && form.querySelector(`#flow-trigger-${trigger}-time`)) || (field && form.querySelector(`#${ids[field]}`));
        if (field === 'excel_worksheets') {
            const enabled = form.querySelector('#flow-excel-enabled');
            enabled.checked = true;
            enabled.dispatchEvent(new Event('change'));
            form.querySelector('#flow-excel-error').textContent = item.msg || error.message;
            input?.setAttribute('aria-invalid', 'true');
        }
        if (input) { _flowRevealStep(form, input); input.focus(); return; }
    }
}

function _flowBuildSteps(form) {
    if (!form || form.dataset.stepsReady) return;
    form.dataset.stepsReady = "1";
    const section = id => form.querySelector(`#${id}`)?.closest(".flow-form-section");
    const python = form.dataset.sourceType === "python";
    const source = section("flow-name"), transform = section("flow-transform-enabled"), schedule = section("flow-schedule-type"), owner = section("flow-owner-help");
    const download = python ? null : section("flow-file-format");
    const recorded = form.querySelector('#flow-execution-method')?.value === 'recorded';
    const sourceGrid = source?.querySelector('.flow-form-grid');
    const website = form.querySelector('#flow-site')?.closest('label');
    if (website) sourceGrid.prepend(website);
    const browser = form.querySelector('#flow-browser-mode')?.closest('label');
    if (browser) sourceGrid.append(browser);
    const trim = form.querySelector('#flow-excel-trim')?.closest('label');
    if (trim) transform?.querySelector('.flow-form-grid')?.prepend(trim);
    const worksheets = form.querySelector('#flow-excel-worksheets');
    if (worksheets) transform?.querySelector('.flow-form-grid')?.prepend(worksheets);
    const name = form.querySelector('#flow-name')?.closest('label');
    if (name) {
        name.classList.add('flow-name-field');
        name.querySelector('span').textContent = 'How do you want to name your flow?';
        form.prepend(name);
    }
    form.querySelectorAll('.flow-section-head').forEach(heading => heading.remove());

    let groups;
    if (python) {
        // Python Flows keep their Output choice (final file or SQL table) together;
        // the radio decides which of the two field groups stays visible.
        const output = form.querySelector("#flow-python-output")?.closest(".flow-form-section");
        const fileFields = form.querySelector("#flow-python-file-fields");
        if (fileFields && !fileFields.querySelector(".flow-filename-preview")) {
            const preview = document.createElement("p"); preview.className = "flow-filename-preview flow-span-2";
            fileFields.append(preview);
        }
        const email = form.querySelector("#flow-email-enabled")?.closest(".flow-form-section");
        groups = [
            ["source", "Python scripts", [source]],
            ["destination", "Output", [output]],
            ["after", "Email the final file", [email]],
            ["schedule", "Schedule and owner", [schedule, owner]],
        ];
    } else {
        const destination = document.createElement("div"); destination.className = "flow-form-grid";
        for (const id of ["flow-output-mode", "flow-destination", "flow-filename"]) {
            const input = form.querySelector(`#${id}`);
            if (input) destination.append(id === "flow-destination" ? input : input.closest("label"));
        }
        if (destination.querySelector("#flow-filename")) {
            const preview = document.createElement("p"); preview.className = "flow-filename-preview flow-span-2";
            destination.append(preview);
        }
        const sql = document.createElement("div"); sql.className = "flow-form-grid";
        const sqlTitle = document.createElement("h3"); sqlTitle.textContent = "SQL handoff";
        for (const id of ["flow-sql-enabled", "flow-sql-fields"]) {
            const input = form.querySelector(`#${id}`);
            if (input) sql.append(id === "flow-sql-enabled" ? input.closest("label") : input);
        }
        // The portal catalog notice and refresh action move with SQL controls.
        const refresh = form.querySelector("#flow-sql-refresh");
        if (refresh && !sql.contains(refresh)) sql.append(refresh.closest(".flow-dialog-help") || refresh);
        transform?.append(sqlTitle, sql);
        // The Email step is the last block of "After download", independent of SQL.
        const email = document.createElement("div"); email.className = "flow-form-grid";
        const emailTitle = document.createElement("h3"); emailTitle.textContent = "Email the final file";
        for (const id of ["flow-email-enabled", "flow-email-fields"]) {
            const input = form.querySelector(`#${id}`);
            if (input) email.append(id === "flow-email-enabled" ? input.closest("label") : input);
        }
        if (email.childElementCount) transform?.append(emailTitle, email);
        const scheduleHeading = schedule?.querySelector("h2");
        if (scheduleHeading) scheduleHeading.textContent = "Schedule";
        groups = [
            ["source", "Source", [form.querySelector("#flow-replicate-section"), source]],
            ...(download && !recorded ? [["download", "What to download", [form.querySelector("#flow-report-filters"), form.querySelector("#flow-export-views-section"), form.querySelector("#flow-download-links-section"), download]]] : []),
            ["destination", "Output", [destination]],
            ["after", "After download", [transform]],
            ["schedule", "Schedule and owner", [schedule, owner]],
        ];
    }
    const anchor = form.querySelector(".flow-form-error");
    if (recorded) download.hidden = true;
    groups.forEach(([key, title, sections], index) => {
        const step = document.createElement("section"); step.className = "flow-step"; step.dataset.step = key;
        step.innerHTML = `<h2><button type="button" id="flow-step-toggle-${key}" class="flow-step-toggle" aria-controls="flow-step-body-${key}" aria-expanded="false"><span class="flow-step-number">${index + 1}</span><span>${title}</span><span aria-hidden="true">⌄</span></button></h2><div class="flow-step-body" id="flow-step-body-${key}" hidden></div>`;
        const body = step.querySelector(".flow-step-body");
        for (const existing of sections.filter(Boolean)) body.append(existing);
        if (index < groups.length - 1) {
            const next = document.createElement("button"); next.type = "button"; next.className = "btn-secondary flow-step-next"; next.textContent = "Next";
            next.addEventListener("click", () => {
                const target = [...form.querySelectorAll(".flow-step")].slice(index + 1).find(step => !step.hidden)?.querySelector(".flow-step-toggle");
                if (target) { _flowRevealStep(form, target); target.focus(); }
            });
            body.append(next);
        }
        step.querySelector(".flow-step-toggle").addEventListener("click", event => {
            if (!body.hidden) { body.hidden = true; event.currentTarget.setAttribute("aria-expanded", "false"); }
            else _flowRevealStep(form, event.currentTarget);
        });
        form.insertBefore(step, anchor);
    });
    const shell = form.closest(".flow-builder-shell");
    shell.querySelectorAll('.flow-summary').forEach(rail => rail.remove());
    shell.classList.add('flow-builder-minimal');
    const update = () => {
        const preview = form.querySelector(".flow-filename-preview");
        if (preview) {
            const values = {flow: form.querySelector("#flow-name")?.value || "Flow", report: "Report", export: "Export", date: "2026-09-05", week: "2026-W01", start_period: "2026-W01", end_period: "2026-W02", year: "2026", week_number: "01", index: "1"};
            preview.textContent = "Filename: " + (form.querySelector("#flow-filename")?.value || "").replace(/\{([a-z_]+)\}/g, (token, key) => values[key] || token);
            if (form.querySelector('#flow-output-mode')?.value === 'direct_replace' && /\{(?:date|week|start_period|end_period|year|week_number)\}/.test(form.querySelector('#flow-filename').value)) {
                preview.textContent += ' — Remove date and period tokens to keep the same file path.';
            }

        }
    };
    form.addEventListener("input", update); form.addEventListener("change", update); update();
    form.addEventListener("invalid", event => {
        event.preventDefault();
        if (form._invalidRevealPending) return;
        form._invalidRevealPending = true;
        const target = event.target;
        queueMicrotask(() => { _flowRevealStep(form, target); target.focus(); form._invalidRevealPending = false; });
    }, true);
    _flowRevealStep(form, form.querySelector(".flow-step-toggle"));
}

function _flowSyncPythonMode(form) {
    if (!form || form.dataset.sourceType !== "python") return;
    const run = form.querySelector('input[name="flow-python-mode"]:checked')?.value === "run";
    const output = form.querySelector('[data-step="destination"]');
    const email = form.querySelector('[data-step="after"]');
    if (output) output.hidden = run;
    if (email) email.hidden = run;
    for (const id of ["flow-python-output-section", "flow-python-email-section"]) {
        const section = form.querySelector(`#${id}`);
        if (section) section.hidden = run;
    }
    const options = form.querySelector("#flow-python-run-options");
    if (options) options.hidden = !run;
    for (const button of form.querySelectorAll(".flow-python-browse")) button.hidden = run;
    const help = form.querySelector("#flow-python-script-help");
    if (help) help.innerHTML = run
        ? "Paste the full path to each .py file (Explorer: Copy as path). Each script runs as it would from PowerShell: in the signed-in Windows session with your normal rights and mapped drives, in its own folder, with the chosen computer Python and only your typed arguments. Upload is unavailable because a script may need neighboring files."
        : "The worker runs each script in place with its own Python. Every script receives <code>--output</code>; from the second script on it also receives <code>--input</code>. The last script writes the final CSV or Excel file. Enter absolute paths or upload a self-contained script.";
    const timeout = form.querySelector("#flow-python-timeout");
    if (timeout) timeout.required = run;
    const emailRecipients = form.querySelector("#flow-email-recipients");
    if (emailRecipients) emailRecipients.required = !run && Boolean(form.querySelector("#flow-email-enabled")?.checked);
    const scheduleNumber = form.querySelector('[data-step="schedule"] .flow-step-number');
    if (scheduleNumber) scheduleNumber.textContent = run ? "2" : "4";
    if (run && (output?.querySelector(".flow-step-body")?.hidden === false || email?.querySelector(".flow-step-body")?.hidden === false)) {
        _flowRevealStep(form, form.querySelector('[data-step="source"] .flow-step-toggle'));
    }
}

async function _flowSubmitBuilder(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    const error = form.querySelector(".flow-form-error");
    const flowId = Number(form.dataset.id);
    button.disabled = true;
    error.textContent = "";
    try {
        _flowExcelValidate(form);
        const body = _flowCollectBuilder();
        const hasUntested = body.execution_method === 'recorded'
            && window._flowUntestedRecordingSelections?.has(flowId);
        if (hasUntested) {
            // Testing is optional: the saved draft becomes the Flow's recording
            // as it is. Only unsaved recording edits stop the save.
            const revisionId = window._flowUntestedRecordingSelections.get(flowId);
            if (!revisionId) throw Error('Save the recording draft before saving this Flow.');
            body.recording_revision_id = revisionId;
        }
        const saved = await (form.dataset.id ? apiPut(`/api/flows/${form.dataset.id}`, body) : apiPostJson("/api/flows", body));
        const archivedEdit = saved.standalone?.archived_edit ? String(saved.standalone.archived_edit).split(/[\\/]/).pop() : "";
        toast(saved.standalone?.state === "error"
            ? `Flow saved; its files could not be updated: ${saved.standalone.message}`
            : archivedEdit ? `Flow saved; your edited run_flow.py was archived as Scripts/versions/${archivedEdit} and the script was refreshed.`
            : hasUntested ? "Flow saved. This recording has not been tested; check the first run output." : "Flow saved");
        window._flowRecordingSelections?.delete(saved.id);
        window._flowUntestedRecordingSelections?.delete(saved.id);
        window._flowBuilderDrafts?.delete(saved.id);
        window._flowBuilderDrafts?.delete('new');
        const replicateFrom = Number(form.dataset.replicateFrom) || 0;
        const replicateRecording = form.dataset.replicateRecording === "1";
        await navigate("flows");
        if (!form.dataset.id && body.execution_method === "recorded" && replicateFrom && replicateRecording) {
            try {
                const copied = await apiPostJson(`/api/flows/${saved.id}/recordings/revisions/copy`, { source_flow_id: replicateFrom });
                toast(`Recording copied from ${copied.provenance?.source_flow_name || "the source flow"} as a draft; open it and save the Flow to use it. Testing is optional.`);
            } catch (err) { toast("Recording not copied: " + err.message); }
        }
        if (!form.dataset.id && body.execution_method === "recorded") {
            _flowShowView("builder", saved);
            await FlowRecordings.open(saved.id, _flowCollectBuilder());
        }
    } catch (err) {
        error.textContent = "Flow not saved: " + err.message;
        _flowRevealServerError(form, err);
        error.scrollIntoView({ behavior: "smooth", block: "nearest" });
        button.disabled = false;
    }
}

function _bindFlowWorkspace() {
    const state = window._flowsState;
    _flowWatchExecutionPane();
    document.querySelectorAll(".flow-classification-tabs button").forEach(button => button.addEventListener("click", () => {
        state.classification = button.dataset.flowClassification;
        _flowShowView("list");
    }));
    document.querySelectorAll(".flow-inline-edit").forEach(select => select.onchange = async () => {
        const flow = state.flows.find(item => item.id === Number(select.dataset.id));
        const field = select.dataset.field;
        const previous = flow[field] ?? "";
        const value = field === "owner_person_id" ? (select.value ? Number(select.value) : null) : select.value;
        select.disabled = true;
        try {
            const updated = await _flowWrite(state, () => apiPatch(`/api/flows/${flow.id}`, { [field]: value }));
            Object.assign(flow, updated);
            if (field === "owner_person_id") {
                const person = (state.people || []).find(item => item.id === value);
                flow.owner_name = person?.name || null;
                flow.owner_email = person?.email || null;
                flow.owner_sql_username = person?.sql_username || null;
                window._flowOwnerCountsChanged?.();
            }
        } catch (err) {
            select.value = String(previous);
            toast("Flow not saved: " + err.message);
        } finally {
            select.disabled = false;
        }
    });
    document.querySelectorAll(".flow-sort").forEach(button => button.addEventListener("click", () => {
        window._flowSortMemory = _flowNextSort(_flowSortState(), button.dataset.key);
        try { sessionStorage.setItem("metronome.flowSort", JSON.stringify(window._flowSortMemory)); } catch (_) {}
        _flowShowView("list");
    }));
    const ownerFilter = document.getElementById("flow-owner-filter");
    if (ownerFilter) ownerFilter.onchange = () => {
        window._flowOwnerFilterMemory = ownerFilter.value;
        try { sessionStorage.setItem("metronome.flowOwner", ownerFilter.value); } catch (_) {}
        _flowShowView("list");
        document.getElementById("flow-owner-filter")?.focus();
    };
    window._flowOwnerCountsChanged = _flowRefreshOwnerFilterCounts;
    document.querySelectorAll("[data-flow-filter]").forEach(select => select.onchange = () => {
        window._flowFilterMemory = {..._flowListFilters(state.flows), [select.dataset.flowFilter]: select.value};
        try { sessionStorage.setItem("metronome.flowFilters", JSON.stringify(window._flowFilterMemory)); } catch (_) {}
        // Open every source with a match so the results are in view.
        const opened = _flowOpenGroups();
        for (const flow of _flowVisibleFlows()) opened.add(_flowSourceGroup(flow));
        try { sessionStorage.setItem("metronome.flowGroups", JSON.stringify([...opened])); } catch (_) {}
        _flowShowView("list");
        document.getElementById(select.id)?.focus();
    });
    const clearFilters = document.getElementById("flow-filters-clear");
    if (clearFilters) clearFilters.onclick = () => {
        window._flowFilterMemory = {};
        window._flowOwnerFilterMemory = "all";
        try { sessionStorage.removeItem("metronome.flowFilters"); sessionStorage.setItem("metronome.flowOwner", "all"); } catch (_) {}
        _flowShowView("list");
        document.getElementById("flow-filter-source")?.focus();
    };
    document.querySelectorAll(".flow-group-toggle").forEach(button => button.addEventListener("click", () => {
        const opened = _flowOpenGroups();
        if (opened.has(button.dataset.group)) opened.delete(button.dataset.group); else opened.add(button.dataset.group);
        try { sessionStorage.setItem("metronome.flowGroups", JSON.stringify([...opened])); } catch (_) {}
        _flowShowView("list");
    }));
    document.querySelectorAll(".flow-standalone-status").forEach(button => button.addEventListener("click", async () => {
        try { const result = await api(`/api/flows/${button.dataset.id}/standalone`); toast(result.state === "current" ? "Flow files are up to date: flow.json, Scripts/run_flow.py and Scripts/README.md. Use Open folder to find them." : `Flow files: ${result.state.replaceAll("_", " ")}. ${result.message || "Save the Flow again to update its files."}`); }
        catch (err) { toast(err.message); }
    }));
    document.querySelectorAll('.flow-sql-reconciled').forEach(button => button.addEventListener('click', async () => {
        if (!window.confirm('Only continue after checking the SQL target and resolving any partial or duplicate data from the interrupted run. This acknowledges reconciliation and allows future runs.')) return;
        try { await apiPostJson(`/api/flows/${button.dataset.id}/sql-reconciled`, {acknowledged:true}); toast('SQL reconciliation acknowledged'); await navigate('flows'); }
        catch (error) { toast(error.message); }
    }));
    document.querySelectorAll('.flow-classification').forEach(button => button.addEventListener('click', async () => {
        const flow = state.flows.find(item => item.id === Number(button.dataset.id));
        const classification = button.dataset.classification;
        button.disabled = true;
        try {
            const updated = await _flowWrite(state, () => apiPatch(`/api/flows/${flow.id}`, {classification}));
            Object.assign(flow, updated);
            toast(classification === 'draft' ? 'Flow moved to Draft flows.' : 'Flow moved to Production.');
            _flowShowView('list');
        } catch (error) {
            toast('Flow classification was not changed: ' + error.message);
            button.disabled = false;
        }
    }));
    document.querySelectorAll(".flow-open-folder").forEach(button => button.addEventListener("click", async () => {
        try {
            const result = await apiPost(`/api/flows/${button.dataset.id}/open-folder`);
            if (result.opened) { toast("Folder opened on this PC."); return; }
            try { await navigator.clipboard.writeText(result.path); toast("Path copied. Open it on the worker PC."); }
            catch (_) { window.prompt("Copy this path and open it on the worker PC:", result.path); }
        } catch (err) { toast(err.message); }
    }));
    $("#flow-add-site-empty")?.addEventListener("click", () => _flowSiteDialog());
    $("#flow-scan-empty")?.addEventListener("click", async () => { const site = state.catalog.sites.find(item => item.enabled); if (!site) return; try { await apiPost(`/api/flows/sites/${site.id}/scan`); toast("Catalog discovery queued"); await navigate("flows"); } catch (err) { toast("Scan not queued: " + err.message); } });
    $("#flow-create-empty")?.addEventListener("click", () => _flowShowView("source-picker"));
    $("#flow-source-outlook")?.addEventListener("click", () => _flowShowView("builder", { _source_type: "outlook" }));
    $("#flow-source-file")?.addEventListener("click", () => _flowShowView("builder", { _source_type: "file" }));
    $("#flow-source-python")?.addEventListener("click", () => _flowShowView("builder", { _source_type: "python" }));
    $("#flow-source-html")?.addEventListener("click", () => _flowShowView("html"));
    $("#flow-source-record")?.addEventListener("click", () => FlowRecordings.create());
    $("#flow-record-review")?.addEventListener("click", () => FlowRecordings.open(Number($("#flow-builder-form").dataset.id), _flowCollectBuilder()));
    $("#flow-source-portal")?.addEventListener("click", () => _flowShowView("builder"));
    $("#flow-source-cancel")?.addEventListener("click", () => _flowShowView("list"));
    $("#flow-add-site")?.addEventListener("click", () => _flowSiteDialog());
    // Discovered-report groups: remember which topics the user opened so the
    // 5-second scan monitor re-render does not collapse them again.
    document.querySelectorAll(".flow-catalog-group").forEach(group => group.addEventListener("toggle", () => {
        const state_ = window._flowsState;
        if (!state_ || state_.catalogFilter || !group.isConnected) return;
        state_.openCatalogTopics = state_.openCatalogTopics || new Set();
        if (group.open) state_.openCatalogTopics.add(group.dataset.topic);
        else state_.openCatalogTopics.delete(group.dataset.topic);
    }));
    const scanLog = $("#flow-scan-log");
    if (scanLog) scanLog.scrollTop = scanLog.scrollHeight;
    document.querySelectorAll(".flow-edit-site").forEach(button => button.onclick = () => _flowSiteDialog(state.catalog.sites.find(site => site.id === Number(button.dataset.id))));
    document.querySelectorAll(".flow-scan-site").forEach(button => button.onclick = async () => {
        button.disabled = true;
        const site = state.catalog.sites.find(item => String(item.id) === String(button.dataset.id));
        const queued = site?.adapter === FLOW_GSCM_ADAPTER
            ? "GSCM bookmark scan queued"
            : "Full ASAP discovery queued";
        try { await apiPost(`/api/flows/sites/${button.dataset.id}/scan?mode=full`); toast(queued); await navigate("flows"); }
        catch (err) { toast("Scan not queued: " + err.message); button.disabled = false; }
    });
    document.querySelectorAll(".flow-scan-site-quick").forEach(button => button.onclick = async () => { button.disabled = true; try { await apiPost(`/api/flows/sites/${button.dataset.id}/scan?mode=partial`); toast("Quick scan queued - report names and menu paths only"); await navigate("flows"); } catch (err) { toast("Quick scan not queued: " + err.message); button.disabled = false; } });
    document.querySelectorAll(".flow-stop-scan").forEach(button => button.onclick = async () => {
        if (button.disabled) return;
        button.disabled = true;
        button.textContent = "Stopping...";
        try {
            const result = await apiPost(`/api/flows/scans/${button.dataset.id}/stop`);
            toast(result.message || "Scan stopped");
            const [catalog, scans, workers, estimates] = await Promise.all([
                api("/api/flows/catalog"), api("/api/flows/scans"), api("/api/flows/workers"), api("/api/flows/estimates"),
            ]);
            let scanEvents = state.scanEvents || [];
            if (scans[0]) {
                try { scanEvents = (await api(`/api/flows/scans/${scans[0].id}/events`)).events || []; } catch (_) {}
            }
            Object.assign(state, { catalog, scans, workers, estimates, scanEvents });
            _flowShowView("catalog");
        } catch (err) {
            toast("Scan not stopped: " + err.message);
            button.disabled = false;
            button.textContent = "Stop scan";
        }
    });
    const catalogFilter = $("#flow-catalog-filter");
    if (catalogFilter) {
        catalogFilter.addEventListener("input", event => {
            state.catalogFilter = event.target.value;
            const caret = event.target.selectionStart;
            _flowShowView("catalog");
            const refocused = $("#flow-catalog-filter");
            if (refocused) { refocused.focus(); refocused.setSelectionRange(caret, caret); }
        });
    }
    document.querySelectorAll(".flow-scan-report").forEach(button => button.onclick = async () => { button.disabled = true; try { await apiPost(`/api/flows/reports/${button.dataset.id}/scan`); toast("Report refresh queued"); await navigate("flows"); } catch (err) { toast("Report refresh not queued: " + err.message); button.disabled = false; } });
    document.querySelectorAll(".flow-edit").forEach(button => button.onclick = () => _flowShowView("builder", state.flows.find(flow => flow.id === Number(button.dataset.id))));
    document.querySelectorAll(".flow-history").forEach(button => button.onclick = () => {
        state.runFilter = {flowId: Number(button.dataset.id), status: ""};
        _flowShowView("runs");
    });
    const filterRuns = async () => {
        state.runFilter = {flowId: Number($("#flow-runs-flow")?.value) || null,
                           status: $("#flow-runs-status")?.value || ""};
        try { await _flowLoadRuns(); } catch (err) { toast("Run history could not load: " + err.message); }
    };
    // Assigned, not added: the table under these is redrawn while the filters stay.
    if ($("#flow-runs-flow")) $("#flow-runs-flow").onchange = filterRuns;
    if ($("#flow-runs-status")) $("#flow-runs-status").onchange = filterRuns;
    if ($("#flow-runs-more")) $("#flow-runs-more").onclick = async event => {
        const button = event.currentTarget;
        button.disabled = true;
        try { await _flowLoadRuns(true); } catch (err) { toast("More runs could not load: " + err.message); }
        if (button.isConnected) button.disabled = false;
    };
    document.querySelectorAll(".flow-delete").forEach(button => button.onclick = () => {
        const flow = state.flows.find(item => item.id === Number(button.dataset.id));
        if (flow) _flowDeleteDialog(flow);
    });
    document.querySelectorAll(".flow-enabled-switch").forEach(input => input.onchange = async () => { const enabled = input.checked; input.disabled = true; try { const updated = await _flowWrite(state, () => apiPatch(`/api/flows/${input.dataset.id}/enabled`, { enabled })); const flow = state.flows.find(item => item.id === updated.id); Object.assign(flow, updated); input.disabled = false; toast(enabled ? "Flow activated" : "Flow paused"); } catch (err) { input.checked = !enabled; input.disabled = false; toast("Flow status not changed: " + err.message); } });
    document.querySelectorAll(".flow-run").forEach(button => button.onclick = async () => { const flow = state.flows.find(item => item.id === Number(button.dataset.id)); button.disabled = true; button.dataset.busy = "true"; try { await apiPost(`/api/flows/${button.dataset.id}/run`); toast(flow?.source_type === "python" ? (flow.python_run_mode === "run" ? "Run queued. The scripts start in the signed-in Windows session, as they would from PowerShell." : "Run queued. The worker will run the Python scripts in order.") : flow?.source_type === "file" ? "Run queued. The worker will read the configured file and force a new snapshot." : flow?.source_type === "outlook" ? "Run queued. The worker will check the signed-in user's Outlook Inbox." : flow?.browser_mode === "headed" ? "Run queued. The selected browser is opening in the BI desktop." : "Run queued for the background worker"); } catch (err) { toast("Run not queued: " + err.message); button.disabled = false; } finally { delete button.dataset.busy; button.disabled = false; _flowRefreshActivity(); } });
    document.querySelectorAll(".flow-stop").forEach(button => button.onclick = async () => { button.disabled = true; button.dataset.busy = "true"; try { const result = await apiPost(`/api/flows/${button.dataset.id}/stop`); toast(result.message || "Run stopped"); } catch (err) { toast("Run not stopped: " + err.message); button.disabled = false; } finally { delete button.dataset.busy; button.disabled = false; _flowRefreshActivity(); } });
    document.querySelectorAll(".flow-retry-views").forEach(button => button.onclick = async () => { button.disabled = true; try { const result = await apiPost(`/api/flows/runs/${button.dataset.id}/retry-views`); toast(`View refresh queued - ${result.remaining_views} view(s) left; SQL insertion is not repeated`); } catch (err) { toast("View refresh not queued: " + err.message); button.disabled = false; return; } _flowReloadRunsAfter(button); });
    document.querySelectorAll(".flow-resume").forEach(button => button.onclick = async () => { button.disabled = true; try { const result = await apiPost(`/api/flows/runs/${button.dataset.id}/resume`); toast(`Resume queued - skipping ${result.skipped_files} saved file(s)`); } catch (err) { toast("Resume not queued: " + err.message); button.disabled = false; return; } _flowReloadRunsAfter(button); });
    document.querySelectorAll('.flow-row-actions a[href^="/flow-runs/"]').forEach(link => {
        if (link.parentElement.querySelector(".ai-investigate-run")) return;
        const runId = Number(link.getAttribute("href").match(/\/flow-runs\/(\d+)/)?.[1]);
        if (!Number.isInteger(runId)) return;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "btn-sm btn-outline ai-investigate-run";
        button.dataset.id = String(runId);
        button.textContent = "Investigate";
        link.before(button);
    });
    document.querySelectorAll(".ai-investigate-run").forEach(button => button.onclick = () => {
        openAIInvestigator(
            { type: "flow_run", id: Number(button.dataset.id) },
            "Explain this Flow run's current recorded state, what completed, and the safest next step."
        );
    });
    $("#flow-builder-cancel")?.addEventListener("click", () => _flowShowView("list"));
    $("#flow-replicate-source")?.addEventListener("change", event => {
        const source = (state.flows || []).find(item => item.id === Number(event.target.value));
        const field = $("#flow-replicate-recording-field");
        if (field) field.hidden = source?.execution_method !== "recorded";
    });
    $("#flow-replicate-apply")?.addEventListener("click", () => {
        const sourceId = Number($("#flow-replicate-source")?.value);
        if (!sourceId) { toast("Choose a flow to replicate"); return; }
        const source = (state.flows || []).find(item => item.id === sourceId);
        if (!source) { toast("That flow is no longer available"); return; }
        // Copy everything except identity: the new flow needs its own name,
        // and it starts paused so a copied schedule cannot fire before it has
        // been reviewed. The SQL table is kept - changing it is usually the
        // only edit - but the name is deliberately left for the user.
        const includeRecording = source.execution_method === "recorded" && ($("#flow-replicate-recording")?.checked ?? true);
        const copy = {
            ...source,
            id: null, name: "", enabled: false, _replicated_from: sourceId, _replicate_recording: includeRecording,
            recording_revision_id: null,
            flow_folder: null, folder_slug: null, folder_state: "unmanaged", target_folder: null,
            last_run_at: null, last_status: null, last_error: null, last_success_at: null,
        };
        _flowShowView("builder", copy);
        const status = $("#flow-replicate-status");
        const picker = $("#flow-replicate-source");
        if (picker) picker.value = String(sourceId);
        if (status) status.textContent = `Copied from ${source.name}. Give this flow a name, then change what differs.${includeRecording ? " Its recording is copied as a new draft when you create the flow." : ""}`;
        const nameInput = $("#flow-name");
        if (nameInput) { nameInput.value = `${source.name} copy`; nameInput.focus(); nameInput.select(); }
        toast(`Settings copied from ${source.name}`);
    });
    // Scan just the report being configured: the fast path to filters when
    // the catalog was built by a quick scan, or when the report changed.
    $("#flow-scan-report-now")?.addEventListener("click", async event => {
        const button = event.currentTarget;
        const status = $("#flow-report-scan-status");
        const reportId = $("#flow-report")?.value;
        if (!reportId) { toast("Choose a report first"); return; }
        button.disabled = true;
        const original = button.textContent;
        button.textContent = "Scanning...";
        // Keep what the user already picked; a rescan should refresh the
        // available options, not silently discard the configuration.
        const previous = {};
        document.querySelectorAll("[data-flow-filter]").forEach(control => {
            previous[control.dataset.flowFilter] = control.multiple
                ? [...control.selectedOptions].map(option => option.value) : control.value;
        });
        try {
            const queued = await apiPost(`/api/flows/reports/${reportId}/scan`);
            if (status) status.textContent = "Scan queued. Waiting for the BI desktop worker...";
            const deadline = Date.now() + 15 * 60 * 1000;
            let scan = null;
            while (Date.now() < deadline) {
                await new Promise(resolve => setTimeout(resolve, 5000));
                const scans = await api("/api/flows/scans");
                scan = scans.find(item => item.id === queued.id);
                if (!scan) break;
                if (status) status.textContent = `Scan ${scan.status}: ${scan.progress?.message || "working..."}`;
                if (["succeeded", "failed", "cancelled"].includes(scan.status)) break;
            }
            if (scan && scan.status !== "succeeded") throw new Error(scan.error || `Scan ${scan.status}`);
            const catalog = await api("/api/flows/catalog");
            window._flowsState.catalog = catalog;
            const report = catalog.reports.find(item => String(item.id) === String(reportId));
            const active = (report?.filters || []).filter(filter => filter.enabled && !filter.stale);
            const section = $("#flow-report-filters .flow-form-grid");
            if (section) {
                const editable = active.filter(filter => filter.control_type !== "week");
                section.innerHTML = editable.length
                    ? editable.map(definition => `<label><span>${esc(definition.label)}${definition.required ? " *" : ""}</span>${_flowFilterControl(definition, previous[definition.filter_key] ?? null)}</label>`).join("")
                    : '<p class="flow-inline-empty">This report has no configurable filters.</p>';
            }
            _flowSyncExportSections(report);
            const start = $("#flow-start-week");
            const end = $("#flow-end-week");
            if (start) start.innerHTML = `<option value="">Choose a discovered week...</option>${_flowDiscoveredWeeks(report, start.value || "")}`;
            if (end) end.innerHTML = `<option value="">Choose a discovered week...</option>${_flowDiscoveredWeeks(report, end.value || "")}`;
            const links = _flowDownloadLinkLabels(report).length;
            if (status) status.textContent = `Scanned: ${active.length} filter(s), ${_flowExportViewLabels(report).length} export view(s)${links ? `, ${links} download link(s)` : ""} discovered.`;
            toast("Report scanned");
        } catch (err) {
            if (status) status.textContent = "Scan failed: " + err.message;
            toast("Report scan failed: " + err.message);
        } finally {
            button.disabled = false;
            button.textContent = original;
        }
    });
    $("#flow-site")?.addEventListener("change", event => {
        // ASAP and GSCM are different websites with different forms: GSCM hides
        // filters, export views, and the period controls entirely. Swapping the
        // report list alone would leave the wrong sections on screen.
        const form = $("#flow-builder-form");
        const previous = _flowSiteIsGscm(state.catalog, form?.dataset.siteId || "");
        const next = _flowSiteIsGscm(state.catalog, event.target.value);
        const previousAsap = _flowSiteIsAsap(state.catalog, form?.dataset.siteId || "");
        const nextAsap = _flowSiteIsAsap(state.catalog, event.target.value);
        if (previous !== next || previousAsap !== nextAsap) {
            const draft = _flowCollectBuilder();
            _flowShowView("builder", {
                ...draft,
                execution_method: !form?.dataset.id && !$('#flow-execution-method') && (next || nextAsap) ? 'recorded' : draft.execution_method,
                id: Number(form?.dataset.id) || null,
                site_id: Number(event.target.value),
                report_id: null,
                selections: {},
                export_views: [],
                download_links: [],
            });
            return;
        }
        const reportSelect = $("#flow-report");
        reportSelect.innerHTML = _flowReportOptions(state.catalog, event.target.value, null);
        reportSelect.dispatchEvent(new Event("change"));
    });
    $("#flow-report")?.addEventListener("change", async event => { const report = state.catalog.reports.find(item => String(item.id) === event.target.value); const section = $("#flow-report-filters"); if (!section) return; section.querySelector(".flow-form-grid").innerHTML = report && report.filters.filter(filter => filter.enabled && !filter.stale && filter.control_type !== "week").length ? report.filters.filter(filter => filter.enabled && !filter.stale && filter.control_type !== "week").map(definition => `<label><span>${esc(definition.label)}${definition.required ? " *" : ""}</span>${_flowFilterControl(definition, null)}</label>`).join("") : '<p class="flow-inline-empty">This discovered report has no additional configurable filters.</p>'; _flowSyncExportSections(report); const hasWeek = _flowHasWeekFilter(report); const period = $("#flow-period-strategy"); if (period) { period.value = hasWeek ? "latest" : "none"; period.dispatchEvent(new Event("change")); } const start = $("#flow-start-week"); const end = $("#flow-end-week"); if (start) start.innerHTML = `<option value="">Choose a discovered week...</option>${_flowDiscoveredWeeks(report, "")}`; if (end) end.innerHTML = `<option value="">Choose a discovered week...</option>${_flowDiscoveredWeeks(report, "")}`; if (report) { try { const estimates = await api(`/api/flows/estimates?site_id=${report.site_id}&report_id=${report.id}`); $("#flow-download-estimate").textContent = _flowDuration(estimates.flow_download.estimated_ms); $("#flow-download-estimate-source").textContent = estimates.flow_download.source; } catch (_) {} } });
    $("#flow-browser-mode")?.addEventListener("change", event => {
        const headed = event.target.value === "headed";
        _flowSyncParallelism();
        $("#flow-browser-mode-help").textContent = headed
            ? "Opens the selected browser in the signed-in BI desktop. Use it to build or debug a flow."
            : "Runs in the background. Best for routine and scheduled downloads.";

    });
    $("#flow-browser-mode")?.dispatchEvent(new Event("change"));
    $("#flow-owner")?.addEventListener("change", event => {
        const owner = (state.people || []).find(person => person.id === Number(event.target.value));
        const help = $("#flow-owner-help");
        const summary = $("#flow-owner-summary");
        if (help) help.innerHTML = _flowOwnerHelp(owner, $("#flow-sql-assign-owner")?.checked ?? true);
        if (summary) summary.innerHTML = _flowOwnerSummary(owner);
    });
    $("#flow-output-mode")?.addEventListener("change", event => {
        const help = $("#flow-output-mode-help");
        const outlook = $("#flow-builder-form")?.dataset.sourceType === "outlook";
        const direct = event.target.value === "direct_replace";
        if (help) help.textContent = direct
            ? outlook ? 'Replaces the same attachment name. Dated attachment names still create different files.'
                : 'Use this file path in Power BI or Excel. Each successful run replaces the previous file.'
            : 'Each run has a separate folder. The last 3 runs are kept.';
        const existingFiles = $("#flow-existing-files-summary");
        const retention = $("#flow-file-retention-summary");
        if (existingFiles) existingFiles.textContent = direct
            ? "Replace an identical resolved filename" : "Keep and add a number suffix";
        if (retention) retention.textContent = direct
            ? "Keep 3 private recovery runs; preserve old stable names"
            : "Keep the newest 3 visible run folders";
    });
    $("#flow-output-mode")?.dispatchEvent(new Event("change"));
    _flowBindExcel($("#flow-builder-form"));
    $("#flow-file-format")?.addEventListener("change", event => {
        const filename = $("#flow-filename");
        const spec = (state.catalog.asap_download_types || []).find(
            item => item.key === event.target.value,
        );
        const suffix = spec?.preferred_suffix || `.${event.target.value}`;
        if (filename) filename.value = filename.value.replace(
            /\.(?:csv|xls|xlsx|html?|txt)$/i, suffix,
        );
    });
    const syncAsapDownloadControls = () => {
        if ($('#flow-execution-method')?.value === 'recorded') return;
        const siteId = Number($("#flow-site")?.value);
        if (!_flowSiteIsAsap(state.catalog, siteId)) return;
        const report = state.catalog.reports.find(
            item => String(item.id) === String($("#flow-report")?.value),
        );
        const selectedViews = [...document.querySelectorAll("[data-flow-export-view]:checked")]
            .map(input => input.value);
        const select = $("#flow-file-format");
        const current = select?.value;
        let capability = _flowAsapCapabilityState(report, selectedViews, current);
        if (select && capability.known) {
            for (const option of select.options) {
                option.disabled = !capability.availableTypes.has(option.value);
            }
            if (select.selectedOptions[0]?.disabled) {
                const fallback = [...select.options].find(option => !option.disabled);
                if (fallback) {
                    select.value = fallback.value;
                    capability = _flowAsapCapabilityState(report, selectedViews, fallback.value);
                    select.dispatchEvent(new Event("change"));
                    return;
                }
            }
        }
        const spec = (state.catalog.asap_download_types || []).find(
            item => item.key === select?.value,
        );
        const downloadOnly = Boolean(spec?.download_only);
        for (const control of [$("#flow-transform-enabled"), $("#flow-sql-enabled")]) {
            if (!control) continue;
            if (downloadOnly) {
                control.checked = false;
                control.dispatchEvent(new Event("change"));
            }
            control.disabled = downloadOnly || (
                control.id === "flow-sql-enabled" && !state.sqlCatalog?.configured
            );
        }
        for (const [key, control, row] of [
            ["export_report_title", $("#flow-export-report-title"), $("#flow-export-report-title-row")],
            ["export_filter_details", $("#flow-export-filter-details"), $("#flow-export-filter-details-row")],
        ]) {
            if (!control) continue;
            const option = capability.options[key] || {};
            control.disabled = capability.known && !option.available;
            if (control.disabled) control.checked = false;
            else if (control.dataset.inherit === "true" && option.checked != null) {
                control.checked = Boolean(option.checked);
            }
            const detail = row?.querySelector("small");
            if (detail && control.disabled) {
                detail.textContent = "This control is unavailable for one or more selected export views.";
            }
        }
        const help = $("#flow-download-type-help");
        if (help && downloadOnly) {
            help.textContent = `${spec.label} is download-only; transformation and SQL are disabled.`;
        }
    };
    $("#flow-file-format")?.addEventListener("change", syncAsapDownloadControls);
    $("#flow-export-views")?.addEventListener("change", syncAsapDownloadControls);
    $("#flow-report")?.addEventListener("change", () => setTimeout(syncAsapDownloadControls, 0));
    for (const control of [$("#flow-export-report-title"), $("#flow-export-filter-details")]) {
        control?.addEventListener("change", () => { control.dataset.inherit = "false"; });
    }
    syncAsapDownloadControls();
    $("#flow-period-strategy")?.addEventListener("change", event => {
        const none = event.target.value === "none";
        const rolling = event.target.value === "rolling";
        const fixed = event.target.value === "fixed";
        $("#flow-start-week").closest("label").hidden = none;
        $("#flow-start-week").required = !none;
        $("#flow-end-week").closest("label").hidden = !fixed;
        $("#flow-end-week").required = fixed;
        $("#flow-window-weeks-field").hidden = !rolling;
        $("#flow-window-weeks").required = rolling;
        if (none) {
            $("#flow-download-mode").value = "single";
            $("#flow-download-mode").disabled = true;
        } else if (rolling) {
            $("#flow-download-mode").value = "one_per_period";
            $("#flow-download-mode").disabled = true;
        } else {
            $("#flow-download-mode").disabled = false;
        }
    });
    const updatePeriodFields = () => {
        const none = $("#flow-period-strategy").value === "none";
        const rolling = $("#flow-period-strategy").value === "rolling";
        const perPeriod = $("#flow-download-mode").value === "one_per_period";
        $("#flow-window-weeks-field").hidden = none || !(rolling || perPeriod);
        $("#flow-window-weeks").required = !none && (rolling || perPeriod);
    };
    $("#flow-download-mode")?.addEventListener("change", updatePeriodFields);
    $("#flow-period-strategy")?.addEventListener("change", updatePeriodFields);
    $("#flow-period-strategy")?.dispatchEvent(new Event("change"));
    const updateTransformFields = () => {
        const enabled = $("#flow-transform-enabled")?.checked || false;
        const fields = $("#flow-transform-fields");
        const input = $("#flow-transform-script");
        if (fields) fields.hidden = !enabled;
        if (input) input.required = enabled;
        if ($("#flow-transform-summary")) $("#flow-transform-summary").textContent = enabled ? "Enabled · script_results" : "Disabled";
    };
    $("#flow-transform-enabled")?.addEventListener("change", updateTransformFields);
    $("#flow-transform-browse")?.addEventListener("click", () => $("#flow-transform-file")?.click());
    $("#flow-transform-file")?.addEventListener("change", async event => {
        const file = event.target.files?.[0];
        if (!file) return;
        const button = $("#flow-transform-browse");
        button.disabled = true;
        const original = button.textContent;
        button.textContent = "Adding...";
        try {
            const body = new FormData();
            body.append("file", file, file.name);
            const saved = await apiPostForm("/api/flows/transform-script", body);
            $("#flow-transform-script").value = saved.script_path;
            $("#flow-transform-script").dispatchEvent(new Event("input", {bubbles: true}));
            toast(`Transformation script added: ${saved.filename}`);
        } catch (err) {
            toast("Script not added: " + err.message);
        } finally {
            event.target.value = "";
            button.disabled = false;
            button.textContent = original;
        }
    });
    updateTransformFields();
    const updateSqlFields = () => {
        const enabled = $("#flow-sql-enabled")?.checked || false;
        const fields = $("#flow-sql-fields");
        const summary = $("#flow-sql-summary");
        if (fields) fields.hidden = !enabled;
        if (summary) {
            const modeText = $("#flow-sql-mode").value === "replace" ? "Replace all rows" : "Append rows";
            const upper = $("#flow-sql-uppercase")?.checked ? " · uppercased values" : "";
            summary.textContent = enabled ? modeText + upper : "Disabled";
        }
    };
    const repopulateSql = () => {
        const targets = state.sqlCatalog.targets || [];
        const database = $("#flow-sql-database").value;
        const schemas = [...new Set(targets.filter(item => item.database === database).map(item => item.schema))];
        const priorSchema = $("#flow-sql-schema").value;
        $("#flow-sql-schema").innerHTML = schemas.map(value => `<option ${value === priorSchema ? "selected" : ""}>${esc(value)}</option>`).join("");
        const schema = $("#flow-sql-schema").value;
        const tables = targets.filter(item => item.database === database && item.schema === schema).map(item => item.table);
        $("#flow-sql-table-options").innerHTML = tables.map(item => `<option value="${esc(item)}"></option>`).join("");
        if ($("#flow-sql-mode").value === "append" && !tables.includes($("#flow-sql-table").value)) $("#flow-sql-table").value = tables[0] || "";
    };
    $("#flow-sql-enabled")?.addEventListener("change", updateSqlFields);
    $("#flow-sql-assign-owner")?.addEventListener("change", () => $("#flow-owner")?.dispatchEvent(new Event("change")));
    $("#flow-sql-uppercase")?.addEventListener("change", updateSqlFields);
    $("#flow-sql-mode")?.addEventListener("change", () => { updateSqlFields(); repopulateSql(); });
    $("#flow-sql-table")?.addEventListener("input", () => {
        // New table names are normalized live: lowercase, spaces -> underscores.
        // A value exactly matching a discovered table is left untouched so
        // existing tables with spaces or uppercase stay selectable for append.
        const input = $("#flow-sql-table");
        const matchesExisting = [...document.querySelectorAll("#flow-sql-table-options option")]
            .some(option => option.value === input.value);
        if (matchesExisting) return;
        const normalized = input.value.replace(/\s/g, "_").toLowerCase();
        if (normalized !== input.value) {
            const start = input.selectionStart;
            const end = input.selectionEnd;
            input.value = normalized;
            input.setSelectionRange(start, end);
        }
    });
    $("#flow-sql-database")?.addEventListener("change", repopulateSql);
    $("#flow-sql-schema")?.addEventListener("change", repopulateSql);
    $("#flow-sql-refresh")?.addEventListener("click", async event => { const button = event.currentTarget; button.disabled = true; try { await apiPost("/api/flows/sql/catalog/refresh"); state.sqlCatalog = await api("/api/flows/sql/catalog"); repopulateSql(); updateSqlFields(); toast("SQL targets refreshed; your draft is preserved."); } catch (err) { toast("SQL targets not refreshed: " + err.message); } finally { button.disabled = false; } });
    if ($("#flow-sql-fields")) updateSqlFields();
    const pythonScripts = $("#flow-python-scripts");
    if (pythonScripts) {
        const renumberPythonScripts = () => {
            const rows = [...pythonScripts.querySelectorAll(".flow-python-script")];
            rows.forEach((row, index) => {
                const input = row.querySelector(".flow-python-script-path");
                input.id = `flow-python-script-${index + 1}`;
                input.setAttribute("aria-label", `Script ${index + 1} path`);
                const argumentsInput = row.querySelector(".flow-python-script-arguments");
                if (argumentsInput) {
                    argumentsInput.id = `flow-python-arguments-${index + 1}`;
                    argumentsInput.setAttribute("aria-label", `Script ${index + 1} arguments`);
                    row.querySelector(".flow-python-arguments-label")?.setAttribute("for", argumentsInput.id);
                }
                const valuesInput = row.querySelector(".flow-python-script-values");
                if (valuesInput) {
                    valuesInput.id = `flow-python-values-${index + 1}`;
                    valuesInput.setAttribute("aria-label", `Script ${index + 1} values`);
                    row.querySelector(".flow-python-values-label")?.setAttribute("for", valuesInput.id);
                }
                row.querySelector(".flow-python-step").textContent = `${index + 1}.`;
                row.querySelector(".flow-python-browse").setAttribute("aria-label", `Browse for script ${index + 1}`);
                const remove = row.querySelector(".flow-python-remove");
                remove.setAttribute("aria-label", `Remove script ${index + 1}`);
                remove.disabled = rows.length === 1;
            });
        };
        $("#flow-python-add")?.addEventListener("click", () => {
            if (pythonScripts.children.length >= 20) { toast("Choose at most 20 Python scripts."); return; }
            pythonScripts.insertAdjacentHTML("beforeend", _flowPythonScriptRowHtml(pythonScripts.children.length + 1));
            renumberPythonScripts();
            _flowSyncPythonMode($("#flow-builder-form"));
            pythonScripts.lastElementChild.querySelector(".flow-python-script-path").focus();
        });
        pythonScripts.addEventListener("input", event => {
            const textarea = event.target.closest(".flow-python-script-values");
            if (!textarea) return;
            const count = textarea.closest(".flow-python-script")?.querySelector(".flow-python-values-count");
            if (count) count.textContent = _flowPythonRunCountLabel(_flowPythonValuesList(textarea.value));
        });
        pythonScripts.addEventListener("click", event => {
            const row = event.target.closest(".flow-python-script");
            if (!row) return;
            if (event.target.closest(".flow-python-remove")) {
                if (pythonScripts.children.length <= 1) return;
                const neighbour = row.nextElementSibling || row.previousElementSibling;
                row.remove();
                renumberPythonScripts();
                neighbour?.querySelector(".flow-python-script-path")?.focus();
            } else if (event.target.closest(".flow-python-browse")) {
                if (document.querySelector('input[name="flow-python-mode"]:checked')?.value === "run") return;
                const picker = $("#flow-python-file");
                picker.dataset.target = row.querySelector(".flow-python-script-path").id;
                picker.click();
            }
        });
        $("#flow-python-file")?.addEventListener("change", async event => {
            const file = event.target.files?.[0];
            const input = document.getElementById(event.target.dataset.target || "");
            if (!file || !input) { event.target.value = ""; return; }
            const button = input.closest(".flow-python-script").querySelector(".flow-python-browse");
            button.disabled = true;
            const original = button.textContent;
            button.textContent = "Adding...";
            try {
                const body = new FormData();
                body.append("file", file, file.name);
                const saved = await apiPostForm("/api/flows/transform-script?target=python", body);
                input.value = saved.script_path;
                input.dispatchEvent(new Event("input", {bubbles: true}));
                toast(`Python script added: ${saved.filename}`);
            } catch (err) {
                toast("Script not added: " + err.message);
            } finally {
                event.target.value = "";
                button.disabled = false;
                button.textContent = original;
            }
        });
        const updatePythonOutput = () => {
            const sql = $("#flow-python-output-sql")?.checked || false;
            const handoff = $("#flow-sql-enabled");
            if (handoff && handoff.checked !== sql) { handoff.checked = sql; handoff.dispatchEvent(new Event("change")); }
            const fileFields = $("#flow-python-file-fields"), sqlFields = $("#flow-python-sql-fields");
            if (fileFields) fileFields.hidden = sql;
            if (sqlFields) sqlFields.hidden = !sql;
        };
        document.querySelectorAll('input[name="flow-python-output"]').forEach(radio => radio.addEventListener("change", updatePythonOutput));
        updatePythonOutput();
    }
    _flowBindViewRefresh();
    const updateEmailFields = () => {
        const enabled = $("#flow-email-enabled")?.checked || false;
        const fields = $("#flow-email-fields");
        const input = $("#flow-email-recipients");
        if (fields) fields.hidden = !enabled;
        if (input) input.required = enabled && document.querySelector('input[name="flow-python-mode"]:checked')?.value !== "run";
    };
    $("#flow-email-enabled")?.addEventListener("change", updateEmailFields);
    if ($("#flow-email-fields")) updateEmailFields();
    $("#flow-schedule-type")?.addEventListener("change", event => {
        const manual = event.target.value === "manual";
        const weekly = event.target.value === "weekly";
        const monthly = event.target.value === "monthly";
        $("#flow-schedule-time").closest("label").hidden = manual;
        $(".flow-weekdays").hidden = !weekly;
        $("#flow-schedule-day-field").hidden = !monthly;
        $("#flow-schedule-day").required = monthly;
        // More triggers apply only to a scheduled Flow; hidden rows are not sent.
        const triggers = $("#flow-triggers");
        if (triggers) {
            triggers.hidden = manual;
            triggers.querySelectorAll("input, select").forEach(input => { input.disabled = manual; });
        }
    });
    $("#flow-schedule-type")?.dispatchEvent(new Event("change"));
    const triggerList = $("#flow-trigger-list");
    if (triggerList) {
        const renderTriggers = triggers => {
            triggerList.innerHTML = triggers.map((trigger, index) => _flowTriggerRowHtml(index + 2, trigger)).join("");
            const full = triggers.length >= _FLOW_MAX_TRIGGERS - 1;
            $("#flow-trigger-add").disabled = full;
            $("#flow-trigger-limit").hidden = !full;
        };
        $("#flow-trigger-add").addEventListener("click", () => {
            const triggers = _flowReadTriggers(triggerList);
            if (triggers.length >= _FLOW_MAX_TRIGGERS - 1) return;
            const scheduleType = $("#flow-schedule-type").value;
            const main = {
                type: scheduleType, time: $("#flow-schedule-time").value,
                days: [...document.querySelectorAll(".flow-weekdays input:checked")].map(input => input.value),
                day: Number($("#flow-schedule-day").value) || 1,
            };
            renderTriggers([...triggers, _flowNextTrigger(triggers.at(-1) || main)]);
            triggerList.lastElementChild.querySelector(".flow-trigger-time").focus();
        });
        triggerList.addEventListener("click", event => {
            const row = event.target.closest(".flow-trigger");
            if (!row || !event.target.closest(".flow-trigger-remove")) return;
            const rows = [...triggerList.children];
            const index = rows.indexOf(row);
            const triggers = _flowReadTriggers(triggerList);
            triggers.splice(index, 1);
            renderTriggers(triggers);
            (triggerList.children[Math.min(index, triggers.length - 1)]?.querySelector(".flow-trigger-remove") || $("#flow-trigger-add")).focus();
        });
        triggerList.addEventListener("change", event => {
            const select = event.target.closest(".flow-trigger-type");
            if (!select) return;
            const row = select.closest(".flow-trigger");
            row.querySelector(".flow-trigger-weekdays").hidden = select.value !== "weekly";
            row.querySelector(".flow-trigger-day-field").hidden = select.value !== "monthly";
            row.querySelector(".flow-trigger-day").required = select.value === "monthly";
        });
    }
    const methodControl = $('#flow-execution-method');
    if (methodControl) {
        const syncMethod = () => {
            const recorded = methodControl.value === 'recorded';
            const report = document.getElementById('flow-report');
            if (report) { report.closest('label').hidden = recorded; report.required = !recorded; }
            const review = document.getElementById('flow-record-review') || document.getElementById('flow-record-start');
            if (review) review.parentElement.hidden = !recorded;
            for (const id of ['flow-start-week', 'flow-end-week', 'flow-window-weeks']) {
                const element = document.getElementById(id);
                if (element && recorded) { element.closest('label').hidden = true; element.required = false; }
            }

            for (const id of ['flow-report-filters', 'flow-export-views-section', 'flow-download-links-section']) {
                const element = document.getElementById(id); if (element && recorded) element.hidden = true;
            }
            for (const id of ['flow-file-format', 'flow-period-strategy', 'flow-download-mode', 'flow-export-report-title', 'flow-export-filter-details', 'flow-download-parallelism']) {
                const element = document.getElementById(id); if (element && recorded) element.closest('label').hidden = true;
            }
        };
        methodControl.addEventListener('change', () => {
            const body = _flowCollectBuilder();
            _flowShowView('builder', {...body, id: Number($('#flow-builder-form').dataset.id) || undefined});
        }); syncMethod();
    }
    _flowBuildSteps($("#flow-builder-form"));
    const pythonForm = $("#flow-builder-form")?.dataset.sourceType === "python" ? $("#flow-builder-form") : null;
    if (pythonForm) {
        pythonForm.querySelectorAll('input[name="flow-python-mode"]').forEach(radio => radio.addEventListener("change", () => {
            _flowSyncPythonMode(pythonForm);
            updateEmailFields();
        }));
        _flowSyncPythonMode(pythonForm);
        $("#flow-python-inspect")?.addEventListener("click", async event => {
            const button = event.currentTarget;
            const result = $("#flow-python-inspect-result");
            const paths = [...pythonForm.querySelectorAll(".flow-python-script-path")].map(input => input.value.trim()).filter(Boolean);
            if (!paths.length) { result.textContent = "Enter a script path first."; return; }
            button.disabled = true;
            result.textContent = "Checking read access and Python…";
            try {
                const checks = await Promise.all(paths.map(path => apiPostJson("/api/flows/python/inspect", {
                    path, interpreter: $("#flow-python-interpreter")?.value.trim() || null,
                })));
                const unreadable = checks.filter(check => !check.readable);
                const python = checks[0].interpreter || checks[0].interpreter_error || "Python unavailable";
                result.textContent = `${paths.length - unreadable.length} of ${paths.length} script(s) readable. Python: ${python}. ${unreadable.map(check => check.hint || `${check.path} is not visible to the Metronome service.`).join(" ")}`;
            } catch (err) { result.textContent = "Check failed: " + err.message; }
            finally { button.disabled = false; }
        });
    }
    $("#flow-builder-form")?.addEventListener("submit", _flowSubmitBuilder);
}

function bindFlowsPage() {
    _flowRefreshActivity();
    document.querySelectorAll(".flow-tabs button").forEach(button => button.onclick = () => _flowShowView(button.dataset.flowView));
    if (window._flowsReturnView) { const view = window._flowsReturnView; delete window._flowsReturnView; _flowShowView(view); }
    $("#flow-create")?.addEventListener("click", () => _flowShowView("source-picker"));
    _bindFlowWorkspace();
    _flowOpenWorksheetRecovery();
}

async function _flowOpenWorksheetRecovery() {
    const url = new URL(location.href);
    const id = Number(url.searchParams.get('edit_flow'));
    if (!Number.isInteger(id) || id <= 0) return;
    const runId = Number(url.searchParams.get('worksheet_run'));
    url.searchParams.delete('edit_flow');
    url.searchParams.delete('worksheet_run');
    history.replaceState(history.state, '', url);
    const state = window._flowsState;
    const flow = state?.flows.find(item => item.id === id);
    if (!flow) { toast('This Flow is no longer available.'); return; }
    let evidence = null;
    if (Number.isInteger(runId) && runId > 0) {
        try {
            const run = await api(`/api/flows/runs/${runId}`);
            if (run.flow_id === id) evidence = [...(run.events || [])].reverse().find(item => item.details?.excel)?.details.excel || null;
        } catch (_) { toast('Worksheet names could not be loaded. Enter the exact names from the workbook.'); }
    }
    if (window._flowsState !== state || state.view !== 'list' || currentPage !== 'flows') return;
    _flowShowView('builder', {...flow, _excel_evidence: evidence});
    const form = $('#flow-builder-form');
    const enabled = $('#flow-excel-enabled');
    enabled.checked = true;
    enabled.dispatchEvent(new Event('change'));
    _flowRevealStep(form, enabled);
    $('#flow-excel-names').focus();
}

// ── Settings > Paths and Flow workers ──
function _pathsImpactHtml(rows) {
    return rows.length ? `<ul>${rows.map(row => `<li><strong>${esc(row.name)}</strong>: ${esc(row.reason)}<br><small>${esc(row.target_folder)}</small></li>`).join("")}</ul>` : '<p>All configured paths fit this root.</p>';
}

async function renderPaths() {
    const state = await api("/api/system/paths");
    return `<div class="page-header"><div><h1>Paths</h1><p>Folders used by Metronome Flows.</p></div></div>
        <section class="settings-panel paths-panel"><form id="paths-form">
        <h2>Flows root</h2><p>Changing the root does not move files. Existing flows keep their paths until adopted. Enforcing paths blocks runs with sources or destinations outside this root.</p>
        <label class="paths-root-label">Root folder <input id="paths-root" required value="${esc(state.flows_root)}"></label>
        <p class="text-muted">Value from ${esc(state.source)}. Default: ${esc(state.default)}</p>
        <label><input type="checkbox" id="paths-create" checked> Create missing source folders</label><br>
        <label><input type="checkbox" id="paths-enforced" ${state.enforced ? "checked" : ""}> Enforce paths for existing flows</label>
        <p>Transformation scripts still run with the worker account's file permissions. Python-script Flows may keep their scripts in any folder.</p>
        <div class="flow-builder-actions"><button type="button" class="btn-secondary" id="paths-check">Check impact</button><button type="submit" class="btn-primary">Save paths</button></div>
        <p id="paths-error" role="alert"></p></form></section>
        <section class="settings-panel paths-panel"><h2>Source folders</h2>${state.source_folders.map(folder => `<p><strong>${esc(folder.name)}</strong> — ${esc(folder.path)}</p>`).join("")}</section>
        <section class="settings-panel paths-panel"><h2>Flows needing relocation if enforcement is enabled</h2><div id="paths-impact">${_pathsImpactHtml(state.flows_outside_root)}</div></section>`;
}

function bindPathsPage() {
    const form = $("#paths-form");
    const body = () => ({flows_root: $("#paths-root").value, create: $("#paths-create").checked, enforced: $("#paths-enforced").checked});
    $("#paths-check").onclick = async () => {
        try { const state = await apiPostJson("/api/system/paths/validate", body()); $("#paths-impact").innerHTML = _pathsImpactHtml(state.flows_outside_root); $("#paths-error").textContent = ""; }
        catch (err) { $("#paths-error").textContent = err.message; }
    };
    form.onsubmit = async event => {
        event.preventDefault();
        const button = form.querySelector('[type="submit"]');
        button.disabled = true;
        try { await apiPut("/api/system/paths", body()); toast("Flow paths saved"); await navigate("paths"); }
        catch (err) { $("#paths-error").textContent = err.message; button.disabled = false; }
    };
}

function _flowCapacityHtml(state) {
    const table = slots => `<table><thead><tr><th>Slot</th><th>Configured</th><th>Worker status</th><th>Current work</th></tr></thead><tbody>${slots.map(slot => `<tr><td>${slot.slot}</td><td>${slot.configured ? 'Yes' : 'No'}</td><td>${esc(slot.status)}</td><td>${slot.current_task_id ? 'Export task ' + slot.current_task_id : slot.current_run_id ? 'Run ' + slot.current_run_id : slot.current_scan_id ? 'Scan ' + slot.current_scan_id : '—'}</td></tr>`).join('')}</tbody></table>`;
    const slotTable = slots => {
        const configured = slots.filter(slot => slot.configured || slot.online || slot.current_run_id || slot.current_scan_id || slot.current_task_id);
        const unused = slots.filter(slot => !configured.includes(slot));
        return table(configured) + (unused.length ? `<details><summary>${unused.length} unused slots</summary>${table(unused)}</details>` : '');
    };
    return `<div class="page-header"><div><h1>Flows settings</h1><p>Global browser and worker settings for all Flows and catalog scans.</p></div></div>
        <section class="settings-panel paths-panel"><form id="flow-capacity-form">
        <h2>Browser</h2><label>Portal browser <select id="flow-browser-channel"><option value="chrome" ${state.browser_channel === 'chrome' ? 'selected' : ''}>Google Chrome</option><option value="msedge" ${state.browser_channel === 'msedge' ? 'selected' : ''}>Microsoft Edge</option></select></label>
        <p>New runs, scans and recordings use this browser. Queued and running work keeps its original browser. Each browser has its own sign-in profile. The same Flow works with both; no duplicate configuration is needed.</p>
        <h2>Recording</h2><label>Default wait before each action (seconds) <input id="flow-recording-wait" type="number" min="1" max="600" step="1" required value="${esc(state.recording_wait_seconds ?? 10)}"></label>
        <h2>Concurrent workers</h2><label>Total active workers · shared limit <select id="flow-total-capacity">${Array.from({length:state.max_slots || 32}, (_, i) => i + 1).map(n => `<option value="${n}" ${n === (state.total_capacity || 12) ? 'selected' : ''}>${n}</option>`).join('')}</select></label><p><strong>${state.active_total ?? ((state.active_headless || 0) + (state.active_headed || 0))} of ${state.total_capacity || 12} total workers active.</strong> Background and visible work share this limit. Start at 12; increase after comparing throughput and failures. Enable enough slots below for the browser modes your flows use.</p><label>Headless capacity <select id="flow-headless-capacity">${Array.from({length:32}, (_, i) => i + 1).map(n => `<option value="${n}" ${n === state.headless_capacity ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        <label>Headed capacity · visible windows <select id="flow-headed-capacity">${Array.from({length:32}, (_, i) => i + 1).map(n => `<option value="${n}" ${n === (state.headed_capacity || 1) ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        <p>${state.online_capacity} of ${state.headless_capacity} configured background slots are online. ${state.active_headless} background operations are active.</p>
        <p>${state.online_headed_capacity || 0} of ${state.headed_capacity || 1} configured visible slots are online. ${state.active_headed || 0} visible operations are active.</p>
        <p>Downloads, recordings, scans and final processing count toward both the shared limit and their browser mode's capacity. Lowering capacity lets active work finish.</p>
        <button class="btn-primary" type="submit">Save settings</button> <button class="btn-secondary" type="button" id="flow-capacity-start">Start background workers</button> <button class="btn-secondary" type="button" id="flow-capacity-start-headed">Start visible workers</button>
        <p id="flow-capacity-result" role="status"></p></form></section>
        <section class="settings-panel paths-panel"><h2>Background slots</h2><p>After adding capacity, run setup.ps1 on the BI desktop to install missing slots. Setup signs in the first worker browsers of each kind (2 unless "Worker browsers signed in during setup" under Settings > Flows says otherwise); every other worker signs in by itself, with the saved portal sign-in, the first time a Flow needs a portal. Existing sessions stay separate.</p>
        ${slotTable(state.slots)}</section>
        <section class="settings-panel paths-panel"><h2>Visible slots</h2><p>Headed runs start these windows automatically on the signed-in BI desktop. Each slot has a separate browser profile; complete sign-in in each window if prompted. Windows close after work finishes and they have been idle for 60 seconds.</p><p>Update Metronome to install all 32 interactive tasks; only configured slots start. Save capacity before starting workers.</p>${slotTable(state.headed_slots || [])}</section>${_flowPortalCapacityHtml(state.portals || [])}`;
}

function _flowPortalCapacityHtml(portals) {
    if (!portals.length) return '';
    return `<section class="settings-panel paths-panel"><h2>Portal limits</h2><p>Each limit covers downloads, recordings and scans across flows and browser modes using that portal. New portal limits start at 4. The shared worker limit still applies.</p>${portals.map(portal => `<form class="flow-portal-capacity" data-id="${portal.id}"><label>${esc(portal.name)} <select aria-label="${esc(portal.name)} concurrent operations">${Array.from({length:32}, (_, i) => i + 1).map(n => `<option value="${n}" ${n === portal.capacity ? 'selected' : ''}>${n}</option>`).join('')}</select></label>${portal.adapter === 'gscm_portal' ? `<details><summary>Bookmark discovery coverage</summary><label>Module values, comma separated (empty = current module)<input data-gscm-modules value="${esc((portal.gscm_discovery?.modules || []).join(', '))}"></label><label>Favorite module control suffix<input data-gscm-module-control value="${esc(portal.gscm_discovery?.module_control_suffix || '')}" placeholder=".form.div_favorite.form.cbo_module"></label><label>Scope tabs<input data-gscm-tabs value="${esc((portal.gscm_discovery?.scope_tabs || ['Private','Public','Custom']).join(', '))}"></label><label><input data-gscm-diagnostic type="checkbox" ${portal.gscm_discovery?.diagnostic_grid ? 'checked' : ''}> Diagnostic rendered-grid sweep</label><small>Normal scans read loaded datasets. Configure module values and the actual Combo component suffix for this deployment; unavailable scopes preserve the previous catalog.</small></details>` : ''} <button type="submit" class="btn-secondary">Save portal settings</button></form>`).join('')}</section>`;
}

async function renderFlowSettings() {
    return _flowCapacityHtml(await api('/api/system/flows'));
}

function bindFlowSettingsPage() {
    document.querySelectorAll('.flow-portal-capacity').forEach(form => form.onsubmit = async event => {
        event.preventDefault(); const button = form.querySelector('button'); button.disabled = true;
        try { await apiPut(`/api/system/flows/portals/${form.dataset.id}`, {capacity:Number(form.querySelector('select').value), ...(form.querySelector('[data-gscm-modules]') ? {gscm_discovery:{modules:form.querySelector('[data-gscm-modules]').value.split(',').map(s => s.trim()).filter(Boolean), module_control_suffix:form.querySelector('[data-gscm-module-control]').value.trim() || null, scope_tabs:form.querySelector('[data-gscm-tabs]').value.split(',').map(s => s.trim()).filter(Boolean), diagnostic_grid:form.querySelector('[data-gscm-diagnostic]').checked}} : {})}); toast('Portal limit saved'); }
        catch (error) { toast(error.message); }
        finally { button.disabled = false; }
    });
    $('#flow-capacity-form').onsubmit = async event => {
        event.preventDefault();
        const button = event.currentTarget.querySelector('[type="submit"]'); button.disabled = true;
        try { await apiPut('/api/system/flows', {total_capacity: Number($('#flow-total-capacity').value), headless_capacity: Number($('#flow-headless-capacity').value), headed_capacity: Number($('#flow-headed-capacity').value), browser_channel: $('#flow-browser-channel').value, recording_wait_seconds: Number($('#flow-recording-wait').value)}); toast('Flows settings saved'); if (currentPage === 'flows') _flowShowView('settings'); else await navigate('flow-settings'); }
        catch (error) { $('#flow-capacity-result').textContent = error.message; button.disabled = false; }
    };
    for (const [selector, mode] of [['#flow-capacity-start', 'headless'], ['#flow-capacity-start-headed', 'headed']]) $(selector).onclick = async event => {
        const button = event.currentTarget; button.disabled = true;
        try { const result = await apiPost(`/api/system/flows/start?mode=${mode}`); $('#flow-capacity-result').textContent = (result.slots || [result]).map(slot => `${slot.worker_id || 'Worker'}: ${slot.message || slot.status}`).join(' · '); }
        catch (error) { $('#flow-capacity-result').textContent = error.message; }
        finally { button.disabled = false; }
    };
}

// ── Router ──

// Configuration pages that are sections of System > Settings instead of System
// menu entries. Each keeps its own renderer and binder here; settings.js gives
// them a place in its left rail and draws them in its panel. "about" is what
// the Settings search matches; "hostOnly" says the server refuses a save from
// another computer; "shared" names registry settings the page's own form also
// saves. Their old addresses (#paths and so on) still open them.
const settingsSubpages = [
    { id: "ai", name: "AI", about: "Operating mode, the model connection and its key, and which features may use AI.",
      hostOnly: true, render: renderAISettings, bind: bindAISettingsPage },
    { id: "paths", name: "Paths", about: "The Flows root folder, its source folders and whether paths are enforced.",
      hostOnly: true, render: renderPaths, bind: bindPathsPage },
    { id: "flow-settings", name: "Flow workers", about: "Portal browser, recording wait, worker capacity and slots, and per-portal limits.",
      hostOnly: true, render: renderFlowSettings, bind: bindFlowSettingsPage,
      // Registry settings this form also holds, and the control that holds each.
      shared: { "flows.browser": "#flow-browser-channel", "flows.total_workers": "#flow-total-capacity",
                "flows.background_workers": "#flow-headless-capacity", "flows.visible_windows": "#flow-headed-capacity",
                "flows.recording_wait_seconds": "#flow-recording-wait" } },
    { id: "premiumviewers", name: "Premium Viewers", about: "Viewer emails whose report views weigh more in usage and impact.",
      hostOnly: false, render: renderPremiumViewers, bind: bindPremiumViewersPage },
];

// "paths" (the old address) and "settings/paths" both name a section of
// Settings; so does "settings/<registry section>". Anything else is null.
function _settingsSectionOf(name) {
    name = String(name || "");
    if (name.startsWith("settings/")) return name.slice("settings/".length);
    return settingsSubpages.some(item => item.id === name) ? name : null;
}

const pages = {
    dashboard: renderDashboard,
    sources: renderSources,
    reports: renderReports,
    lineage: renderLineageDiagram,
    scanner: renderScannerAdmin,
    changelog: renderChangelog,
    create: renderCreate,
    users: renderUsers,
    // settings.js is a separate file. Looked up when the page is opened, so
    // app.js still loads where that file is not included (the preview pages).
    settings: section => renderSettings(section),
    dataquality: renderDataQuality,
    dataauditor: () => window.DataAuditor.render(),
    email: renderEmail,
    recurrences: renderRecurrences,
    export: renderExport,
    flows: renderFlows,
    eventlog: renderEventLog,
    faq: renderFaq,
    updates: renderUpdates,
    refreshschedule: renderScannerAdmin,
};

// Map old hash routes to new pages for backwards compat
const pageAliases = { validation: "dashboard", alerts: "dashboard", issues: "dashboard", actions: "dashboard", overview: "dashboard", tasks: "dashboard", scripts: "flows", scheduledtasks: "flows", powerautomate: "flows", dataimport: "flows", refreshschedule: "scanner" };

let currentPage = "dashboard";
let navigationRequestId = 0;

// Write the address without triggering hashchange. Nothing is written when it
// is already right: an unchanged hash fires no event, and the skip flag would
// then swallow the next real one (Back, or an address typed by hand).
function _setAddress(address, replace) {
    if (location.hash.replace(/^#/, "") === address) return;
    if (replace) { history.replaceState(null, "", `#${address}`); return; }
    window._skipHash = true;
    location.hash = address;
}

async function navigate(page) {
    window.DataAuditor?.dispose();
    window.DataOverview?.dispose();
    _flowStopActivityMonitor();
    clearTimeout(window._flowCatalogMonitorTimer);
    // Resolve aliases for old routes
    if (pageAliases[page]) page = pageAliases[page];
    // A page that moved into Settings, or one of its sections by address.
    const section = _settingsSectionOf(page);
    if (section !== null) page = "settings";
    if (!pages[page]) page = "dashboard";
    const address = page === "dashboard" ? "" : section ? `settings/${section}` : page;
    const here = location.hash.slice(1);
    // An old address for the same section (#paths) is rewritten, so Back does
    // not return to it and bounce forward again.
    const sameSection = section !== null && _settingsSectionOf(here) === section;
    // Settings is already on screen: change its section and keep the rest.
    if (section && currentPage === "settings" && document.getElementById("st-page")) {
        _setAddress(address, sameSection);
        await settingsOpenSection(section);
        return;
    }
    const requestId = ++navigationRequestId;
    currentPage = page;

    // Plain "settings" reopens the section it was left on, and the page then
    // writes that section's address itself; an address already inside Settings
    // is left alone meanwhile.
    if (!(page === "settings" && !section && /^settings(\/|$)/.test(here))) _setAddress(address, sameSection);

    // Reset lazy-init flags
    window._lineageBound = false;

    $$("nav a[data-page]").forEach(a => {
        a.classList.toggle("active", a.dataset.page === page);
    });
    // Highlight parent nav-group when a child page is active
    $$("nav .nav-group").forEach(g => {
        const childPages = (g.dataset.pages || "").split(",");
        g.classList.toggle("active", childPages.includes(page));
    });

    // Save scroll position before destroying the page
    const prevPage = window._prevNavPage;
    const scrollY = window.scrollY;
    if (prevPage) {
        try { sessionStorage.setItem("scroll_" + prevPage, String(scrollY)); } catch (_) {}
    }
    window._prevNavPage = page;

    const app = $("#app");
    app.innerHTML = '<div class="loading">Loading...</div>';

    try {
        const html = await pages[page](section || undefined);
        if (requestId !== navigationRequestId || page !== currentPage) return;
        app.innerHTML = html;

        bindDataTables();
        detectTableScroll();

        // Restore scroll position if returning to same page
        if (prevPage === page) {
            const savedScroll = sessionStorage.getItem("scroll_" + page);
            if (savedScroll) requestAnimationFrame(() => window.scrollTo(0, parseInt(savedScroll)));
        }
        if (page === "dashboard") {
            window.DataOverview.bind();
            // Update nav health dot
            const navDot = document.getElementById("nav-health-dot");
            const dd = window._dashboardData;
            if (navDot && dd) {
                if (dd.sources_outdated > 0 || dd.alerts_active > 5) navDot.style.background = "var(--red)"; // degraded
                else if (dd.sources_stale > 0) navDot.style.background = "var(--red)"; // degraded (legacy stale)
                else navDot.style.background = "var(--green)"; // healthy
            }
            // Clickable stat card sub-labels: filter navigation
            document.querySelectorAll(".stat-filter[data-filter]").forEach(dot => {
                dot.addEventListener("click", async (e) => {
                    e.stopPropagation();
                    const filterVal = dot.dataset.filter;
                    await navigate("sources");
                    const dt = window._dt && window._dt["dt-sources"];
                    if (dt) {
                        dt.filters["status"] = filterVal;
                        const filterInput = document.querySelector('tr.filter-row input[data-dt="dt-sources"][data-fcol="status"]');
                        if (filterInput) filterInput.value = filterVal;
                        _refreshDT("dt-sources");
                    }
                });
            });
            // Clickable stat cards: navigate to target page
            document.querySelectorAll(".stat-card-clickable[data-navigate]").forEach(card => {
                card.addEventListener("click", () => navigate(card.dataset.navigate));
                card.addEventListener("keydown", (e) => {
                    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); navigate(card.dataset.navigate); }
                });
            });
            // Health bar tooltips
            const healthTooltip = document.getElementById("health-tooltip");
            if (healthTooltip) {
                document.querySelectorAll(".health-bar .segment[data-tooltip]").forEach(seg => {
                    seg.addEventListener("mouseenter", () => {
                        healthTooltip.textContent = seg.dataset.tooltip;
                        healthTooltip.classList.add("visible");
                        const rect = seg.getBoundingClientRect();
                        const containerRect = seg.closest(".health-bar-container").getBoundingClientRect();
                        healthTooltip.style.left = (rect.left + rect.width / 2 - containerRect.left) + "px";
                    });
                    seg.addEventListener("mouseleave", () => {
                        healthTooltip.classList.remove("visible");
                    });
                });
            }
            // Health bar click-to-filter navigation
            document.querySelectorAll(".segment-clickable[data-filter]").forEach(seg => {
                seg.addEventListener("click", async () => {
                    const filterVal = seg.dataset.filter;
                    await navigate("sources");
                    const dt = window._dt && window._dt["dt-sources"];
                    if (dt) {
                        dt.filters["status"] = filterVal;
                        const filterInput = document.querySelector('tr.filter-row input[data-dt="dt-sources"][data-fcol="status"]');
                        if (filterInput) filterInput.value = filterVal;
                        _refreshDT("dt-sources");
                    }
                });
            });
            // Dashboard alerts (table + person filter chips)
            bindDashboardAlerts();
            // Draw health trend chart
            drawHealthTrendChart();
        }
        if (page === "scanner") bindScannerAdmin();
        if (page === "sources") bindSourcesPage();
        if (page === "reports") bindReportsPage();
        if (page === "flows") bindFlowsPage();
        if (page === "create") bindCreatePage();
        if (page === "users") bindUsersPage();
        if (page === "settings") bindSettingsPage();
        if (page === "changelog") bindChangelogPage();
        if (page === "dataquality") bindDataQualityPage();
        if (page === "dataauditor") window.DataAuditor.bind();
        if (page === "email") bindEmailPage();
        if (page === "recurrences") bindRecurrencesPage();
        if (page === "export") bindExportPage();
        if (page === "faq") bindFaqPage();
        if (page === "eventlog") bindEventLogPage();
        if (page === "updates") bindUpdatesPage();
        if (page === "lineage") bindLineageDiagramPage();
    } catch (err) {
        if (requestId !== navigationRequestId || page !== currentPage) return;
        app.innerHTML = '<div class="empty-state" style="margin-top:2rem"><strong>Failed to load page</strong><br><span style="color:var(--text-dim);font-size:0.8rem">' + esc(err.message) + '</span><br><br><button onclick="navigate(\'' + page + '\')" class="btn-outline" style="font-size:0.8rem">Retry</button></div>';
    }
}

function _pollScannerWorkStatus() {
    if (window._scannerWorkPoll) clearTimeout(window._scannerWorkPoll);
    const poll = async () => {
        const panel = document.getElementById("scanner-work-status");
        if (!panel || currentPage !== "scanner") return;
        try {
            const jobs = await api("/api/scanner/jobs");
            const priorActive = Number(panel.dataset.activeCount || 0);
            const activeCount = jobs.filter(job => job.active).length;
            panel.innerHTML = _scannerJobsHtml(jobs);
            panel.dataset.activeCount = String(activeCount);
            if (priorActive > 0 && activeCount === 0) {
                navigate("scanner");
                return;
            }
        } catch (_) {
            // Keep the last authoritative snapshot visible during a brief API outage.
        }
        const stillActive = Number(panel.dataset.activeCount || 0) > 0;
        window._scannerWorkPoll = setTimeout(poll, stillActive ? 3000 : 8000);
    };
    window._scannerWorkPoll = setTimeout(poll, 1000);
}

function bindScannerAdmin() {
    document.querySelectorAll(".scanner-accordion-button").forEach(button => {
        button.addEventListener("click", () => {
            const panel = document.getElementById(button.getAttribute("aria-controls"));
            const expanded = button.getAttribute("aria-expanded") === "true";
            button.setAttribute("aria-expanded", String(!expanded));
            if (panel) panel.hidden = expanded;
        });
    });
    document.querySelectorAll(".scanner-info-button").forEach(button => {
        const wrapper = button.closest(".scanner-info-wrap");
        button.addEventListener("focus", () => wrapper?.classList.remove("scanner-info-dismissed"));
        wrapper?.addEventListener("mouseleave", () => wrapper.classList.remove("scanner-info-dismissed"));
        button.addEventListener("keydown", event => {
            if (event.key === "Escape") {
                event.preventDefault();
                wrapper?.classList.add("scanner-info-dismissed");
                button.blur();
            }
        });
    });
    document.querySelectorAll(".scanner-module-history").forEach(history => {
        history.addEventListener("toggle", async () => {
            if (!history.open || history.dataset.loaded === "true") return;
            const body = history.querySelector(".scanner-module-history-body");
            history.dataset.loaded = "true";
            if (body) body.textContent = "Loading recent runs…";
            try {
                const runs = await api(`/api/scanner/modules/${encodeURIComponent(history.dataset.moduleKey)}/runs?limit=5`);
                if (body) body.innerHTML = _scannerModuleHistoryHtml(runs);
            } catch (err) {
                history.dataset.loaded = "false";
                if (body) body.textContent = `Recent runs could not be loaded: ${err.message}`;
            }
        });
    });
    document.querySelectorAll(".btn-run-module").forEach(button => {
        button.addEventListener("click", async () => {
            button.disabled = true;
            button.textContent = "Starting…";
            try {
                const result = await apiPost(`/api/scanner/modules/${encodeURIComponent(button.dataset.moduleKey)}/runs`);
                toast(result.message || "Module run started.");
                await navigate("scanner");
            } catch (err) {
                toast("Module was not started: " + err.message);
                button.disabled = false;
                button.textContent = "Run module";
            }
        });
    });
    const scheduleInput = document.getElementById("overall-refresh-time");
    const scheduleButton = document.getElementById("btn-save-refresh-schedule");
    scheduleButton?.addEventListener("click", async () => {
        scheduleButton.disabled = true;
        try {
            const result = await apiPut("/api/system/refresh-schedule", { refresh_time: scheduleInput.value });
            toast(result.reschedule_error ? "Time saved; scheduler will apply it after restart." : `Daily refresh set to ${result.refresh_time}.`);
            await navigate("scanner");
        } catch (err) {
            toast("Schedule was not saved: " + err.message);
            scheduleButton.disabled = false;
        }
    });
    const recipients = document.getElementById("scanner-notification-recipients");
    const saveRecipients = document.getElementById("btn-save-scanner-notifications");
    saveRecipients?.addEventListener("click", async () => {
        const values = recipients.value.split(/[\n,;]+/).map(value => value.trim()).filter(Boolean);
        saveRecipients.disabled = true;
        try {
            const result = await apiPut("/api/scanner/notification-settings", { recipients: values });
            toast(`${result.recipients.length} failure recipient(s) saved.`);
            await navigate("scanner");
        } catch (err) {
            toast("Recipients were not saved: " + err.message);
            saveRecipients.disabled = false;
        }
    });
    const testRecipients = document.getElementById("btn-test-scanner-notifications");
    testRecipients?.addEventListener("click", async () => {
        testRecipients.disabled = true;
        try {
            const result = await apiPost("/api/scanner/notification-settings/test");
            toast(result.message || "Test email queued to Outlook.");
        } catch (err) {
            toast("Test email was not queued: " + err.message);
        } finally { testRecipients.disabled = false; }
    });
    bindScannerButtons();
}

function bindScannerButtons() {
    // Log toggle
    document.querySelectorAll(".log-toggle").forEach(h2 => {
        h2.addEventListener("click", () => {
            const target = document.getElementById(h2.dataset.target);
            if (target) {
                const showing = target.style.display !== "none";
                target.style.display = showing ? "none" : "";
                const hint = h2.querySelector("span");
                if (hint) hint.textContent = showing ? "- click to expand" : "- click to collapse";
            }
        });
    });

    const btnScan = $("#btn-scan");
    if (btnScan) {
        btnScan.addEventListener("click", async () => {
            btnScan.disabled = true;
            btnScan.textContent = "Starting...";
            try {
                const result = await apiPost("/api/scanner/jobs/full-scan");
                toast(result.message || "Full scan started. Progress is shown on Scanner.");
                navigate("scanner");
            } catch (err) {
                toast("Scan was not started: " + err.message);
                btnScan.disabled = false;
                btnScan.textContent = "Run Scan Now";
            }
        });
    }

    const btnProbe = $("#btn-probe");
    if (btnProbe) {
        btnProbe.addEventListener("click", async () => {
            btnProbe.disabled = true;
            btnProbe.textContent = "Starting...";
            try {
                const result = await apiPost("/api/scanner/jobs/probe");
                toast(result.message || "Source probe started. Progress is shown on Scanner.");
                navigate("scanner");
            } catch (err) {
                toast("Probe was not started: " + err.message);
                btnProbe.disabled = false;
                btnProbe.textContent = "Probe Sources";
            }
        });
    }

    const btnDiagnose = $("#btn-diagnose");
    if (btnDiagnose) {
        btnDiagnose.addEventListener("click", async () => {
            const panel = $("#diagnose-panel");
            if (!panel) return;
            // Toggle off if already showing
            if (panel.style.display !== "none") {
                panel.style.display = "none";
                return;
            }
            btnDiagnose.disabled = true;
            btnDiagnose.textContent = "Diagnosing...";
            try {
                const d = await api("/api/scanner/diagnose");
                panel.innerHTML = renderDiagnosePanel(d);
                panel.style.display = "";
            } catch (err) {
                panel.innerHTML = `<div class="section" style="border-left:3px solid var(--red);padding-left:0.75rem;margin-bottom:1.25rem"><h2>Diagnostics Error</h2><pre class="scan-log">${esc(err.message)}</pre></div>`;
                panel.style.display = "";
            }
            btnDiagnose.disabled = false;
            btnDiagnose.textContent = "Diagnose";
        });
    }

    const btnStopPbiSync = $("#btn-stop-pbi-sync");
    if (btnStopPbiSync) {
        btnStopPbiSync.addEventListener("click", async () => {
            if (!confirm("Stop all running or pending scanner refresh, probe, and Power BI sync work?")) return;
            btnStopPbiSync.disabled = true;
            btnStopPbiSync.textContent = "Stopping...";
            try {
                const result = await apiPost("/api/scanner/pbi-sync/stop");
                toast(result.message || "Sync stop requested");
                navigate("scanner");
            } catch (err) {
                toast("Stop refresh work failed: " + err.message);
                btnStopPbiSync.disabled = false;
                btnStopPbiSync.textContent = "Stop Refresh Work";
            }
        });
    }

    const btnPbiConnect = $("#btn-pbi-connect");
    if (btnPbiConnect) {
        btnPbiConnect.addEventListener("click", async () => {
            btnPbiConnect.disabled = true;
            btnPbiConnect.textContent = "Starting sign-in...";
            const box = document.getElementById("pbi-connect-box");
            if (box) box.innerHTML = '<div class="pbi-sync-warning">Contacting the Microsoft sign-in service from the server... this can take up to a minute if the network blocks or proxies the connection.</div>';
            try {
                const controller = new AbortController();
                const timer = setTimeout(() => controller.abort(), 75000);
                const res = await fetch("/api/scanner/pbi-auth/connect", { method: "POST", headers: apiHeaders(), signal: controller.signal });
                clearTimeout(timer);
                if (!res.ok) {
                    const hint = res.status === 404
                        ? "The app service is still running old code. Update and restart the service, then reload this page."
                        : `The connect endpoint returned HTTP ${res.status}. Check the service error log.`;
                    if (box) box.innerHTML = `<div class="pbi-sync-warning">${esc(hint)}</div>`;
                    toast("Connect failed: " + hint);
                    return;
                }
                const flow = await res.json();
                if (box) box.innerHTML = _pbiDeviceFlowHtml(flow);
                if (flow.status === "pending") {
                    btnPbiConnect.textContent = "Waiting for sign-in...";
                    _watchPbiDeviceFlow();
                    return;
                }
                toast(flow.message || "Could not start the Microsoft sign-in");
            } catch (err) {
                const msg = err.name === "AbortError"
                    ? "No reply from the app after 75 seconds. The server may be unable to reach login.microsoftonline.com (firewall or missing proxy). Check the service error log."
                    : "Connect failed: " + err.message;
                if (box) box.innerHTML = `<div class="pbi-sync-warning">${esc(msg)}</div>`;
                toast(msg);
            } finally {
                if (btnPbiConnect.textContent === "Starting sign-in...") {
                    btnPbiConnect.disabled = false;
                    btnPbiConnect.textContent = "Connect Power BI";
                }
            }
        });
    }

    const btnPbiDisconnect = $("#btn-pbi-disconnect");
    if (btnPbiDisconnect) {
        btnPbiDisconnect.addEventListener("click", async () => {
            if (!confirm("Forget the saved Microsoft account? Scheduled syncs will fall back to the interactive sign-in window until you connect again.")) return;
            try {
                const result = await apiPost("/api/scanner/pbi-auth/disconnect");
                toast(result.message || "Disconnected");
                navigate("scanner");
            } catch (err) {
                toast("Disconnect failed: " + err.message);
            }
        });
    }

    // Resume polling if a device-code sign-in is already in progress
    const flowNote = document.getElementById("pbi-flow-note");
    if (flowNote) _watchPbiDeviceFlow();
    _pollScannerWorkStatus();
}

function renderDiagnosePanel(d) {
    const errBlock = d.errors.length > 0
        ? `<div style="background:rgba(239,68,68,0.08);border:1px solid var(--red);border-radius:6px;padding:0.6rem 0.75rem;margin-bottom:0.75rem">
            <strong style="color:var(--red)">Errors (${d.errors.length})</strong>
            <ul style="margin:0.4rem 0 0 1.2rem;padding:0;color:var(--red)">${d.errors.map(e => `<li>${esc(e)}</li>`).join("")}</ul>
           </div>`
        : "";

    const pathStatus = d.exists
        ? (d.is_dir ? '<span style="color:var(--green)">exists (directory)</span>' : '<span style="color:var(--yellow)">exists (not a directory)</span>')
        : '<span style="color:var(--red)">does not exist</span>';

    // Directory listing
    let dirListHtml = "";
    if (d.directory_listing.length > 0) {
        const rows = d.directory_listing.map(e => {
            const icon = e.is_dir ? "DIR" : "FILE";
            const size = e.size_bytes != null ? ` (${(e.size_bytes / 1024).toFixed(1)} KB)` : "";
            const isPbix = e.name.endsWith(".pbix") ? ' style="color:var(--green)"' : "";
            const isSemantic = e.name.toLowerCase().endsWith(".semanticmodel") ? ' style="color:var(--blue)"' : "";
            return `<span style="color:var(--text-dim);display:inline-block;width:3rem">${icon}</span> <span${isPbix || isSemantic}>${esc(e.name)}</span>${size}`;
        }).join("\n");
        dirListHtml = `<pre class="scan-log" style="max-height:200px">${rows}</pre>`;
    } else if (d.exists) {
        dirListHtml = `<div style="color:var(--text-dim);font-size:0.8rem">Directory is empty</div>`;
    }

    // Steps
    const stepsHtml = d.steps.map(s => {
        const found = s.found != null ? ` - found ${s.found}` : "";
        const result = s.result ? ` - ${s.result}` : "";
        const extra = s.tables != null ? ` (${s.tables} tables, ${s.measures} measures)` : "";
        const files = s.files && s.files.length > 0 ? `\n    ${s.files.join("\n    ")}` : "";
        return `${esc(s.action)}${found}${result}${extra}${files}`;
    }).join("\n");

    // TMDL folder analysis
    let tmdlHtml = "";
    if (d.tmdl_folders.length > 0) {
        const rows = d.tmdl_folders.map(f => {
            const checks = [
                f.has_semantic_model ? '<span style="color:var(--green)">SemanticModel</span>' : '<span style="color:var(--red)">SemanticModel</span>',
                f.has_definition ? '<span style="color:var(--green)">Definition</span>' : '<span style="color:var(--text-dim)">Definition</span>',
                f.has_tables ? '<span style="color:var(--green)">Tables</span>' : '<span style="color:var(--text-dim)">Tables</span>',
            ].join(" / ");
            const tmdlCount = f.tmdl_file_count > 0 ? ` - ${f.tmdl_file_count} .tmdl files` : "";
            const reason = f.skip_reason ? `<div style="color:var(--yellow);font-size:0.72rem;margin-left:1rem">${esc(f.skip_reason)}</div>` : `<div style="color:var(--green);font-size:0.72rem;margin-left:1rem">OK${tmdlCount}</div>`;
            const contents = f.contents.length > 0 ? `<div style="color:var(--text-dim);font-size:0.68rem;margin-left:1rem">Contents: ${f.contents.join(", ")}</div>` : "";
            return `<div style="padding:0.3rem 0;border-bottom:1px solid var(--border)"><strong>${esc(f.folder)}</strong> ${checks}${reason}${contents}</div>`;
        }).join("");
        tmdlHtml = `<div class="section"><h2>TMDL Folder Analysis</h2><div style="font-size:0.82rem">${rows}</div></div>`;
    }

    // PBIX file list
    let pbixHtml = "";
    if (d.pbix_files.length > 0) {
        pbixHtml = `<div class="section"><h2>PBIX Files Found (${d.pbix_files.length})</h2><pre class="scan-log">${d.pbix_files.map(f => esc(f)).join("\n")}</pre></div>`;
    }

    return `
        <div class="section" style="border-left:3px solid var(--blue);padding-left:0.75rem;margin-bottom:1.25rem">
            <h2>Scanner Diagnostics</h2>
            ${errBlock}
            <table style="font-size:0.82rem;margin-bottom:0.75rem">
                <tr><td style="padding-right:1rem;color:var(--text-dim)">Raw path</td><td><code>${esc(d.raw_path)}</code></td></tr>
                <tr><td style="padding-right:1rem;color:var(--text-dim)">Resolved path</td><td><code>${esc(d.resolved_path)}</code></td></tr>
                <tr><td style="padding-right:1rem;color:var(--text-dim)">Status</td><td>${pathStatus}</td></tr>
                <tr><td style="padding-right:1rem;color:var(--text-dim)">Mode</td><td>${d.mode ? esc(d.mode).toUpperCase() : "N/A"}</td></tr>
            </table>
            <h3 style="font-size:0.82rem;margin-bottom:0.4rem">Directory Listing</h3>
            ${dirListHtml}
            <h3 style="font-size:0.82rem;margin:0.75rem 0 0.4rem">Discovery Steps</h3>
            <pre class="scan-log">${stepsHtml}</pre>
            ${pbixHtml}
            ${tmdlHtml}
        </div>
    `;
}


// ── Read-only run analysis ──

function initAIChatPanel() {
    if (document.getElementById("ai-chat-panel")) return;

    // This contextual drawer has no global launcher. It opens only from an
    // exact Flow/Pipeline run shortcut or a deep link. Dashboard Alerts render
    // the same structured analysis inside their own detail surface.
    const overlay = document.createElement("div");
    overlay.className = "ai-chat-overlay";
    overlay.id = "ai-chat-overlay";
    document.body.appendChild(overlay);

    // Panel
    const panel = document.createElement("div");
    panel.className = "ai-chat-panel";
    panel.id = "ai-chat-panel";
    panel.innerHTML = `
        <div class="ai-chat-header">
            <h3>Run Analysis</h3>
            <button class="ai-chat-close" id="ai-chat-close" aria-label="Close run analysis">&times;</button>
        </div>
        <div class="ai-focus-strip" id="ai-focus-strip" hidden></div>
        <div class="ai-chat-messages" id="ai-chat-messages" aria-live="polite">
            <div class="ai-msg assistant">
                <p>Select <strong>Investigate</strong> on a Flow or Pipeline run. Analysis can read that exact run's evidence, but it cannot execute, retry, resume, refresh, edit, or send anything.</p>
            </div>
        </div>
        <div class="ai-chat-quick" id="ai-chat-quick" style="display:none">
            <button class="ai-quick-chip" data-q="Explain what failed and the likely cause.">What failed?</button>
            <button class="ai-quick-chip" data-q="Explain exactly what completed before this run stopped.">What completed?</button>
            <button class="ai-quick-chip" data-q="What is the safest next step, based only on the recorded preflight?">Safest next step</button>
        </div>
        <div class="ai-chat-input-area">
            <textarea class="ai-chat-input" id="ai-chat-input" placeholder="Select a run to investigate" rows="1" disabled></textarea>
            <button class="ai-chat-send" id="ai-chat-send" disabled>&#9654;</button>
        </div>
    `;
    document.body.appendChild(panel);

    // Bind events
    overlay.addEventListener("click", () => toggleAIChat(false));
    document.getElementById("ai-chat-close").addEventListener("click", () => toggleAIChat(false));
    document.getElementById("ai-chat-send").addEventListener("click", sendAIChat);

    const input = document.getElementById("ai-chat-input");
    input.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            sendAIChat();
        }
    });
    // Auto-resize
    input.addEventListener("input", () => {
        input.style.height = "auto";
        input.style.height = Math.min(input.scrollHeight, 100) + "px";
    });

    // Quick chips
    document.querySelectorAll(".ai-quick-chip").forEach(chip => {
        chip.addEventListener("click", () => {
            input.value = chip.dataset.q;
            sendAIChat();
        });
    });
    _restoreAIInvestigation();
}

function toggleAIChat(open) {
    const panel = document.getElementById("ai-chat-panel");
    const overlay = document.getElementById("ai-chat-overlay");
    if (!panel || !overlay) return;
    if (open) {
        panel.classList.add("open");
        overlay.classList.add("visible");
        document.body.classList.add("ai-panel-open");
        const input = document.getElementById("ai-chat-input");
        (input.disabled ? document.getElementById("ai-chat-close") : input).focus();
    } else {
        panel.classList.remove("open");
        overlay.classList.remove("visible");
        document.body.classList.remove("ai-panel-open");
    }
}

let _aiFocus = null;
let _aiActiveRunId = null;
let _aiPollTimer = null;
let _aiPollFailures = 0;
let _aiFocusGeneration = 0;
let _aiCreatePending = false;
let _alertAnalysisGeneration = 0;
const ALERT_ANALYSIS_FRESHNESS_MS = 15000;

function _positiveInteger(value) {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function _normalizeOccurrenceFocusType(value) {
    const normalized = String(value || "").trim().toLowerCase();
    if (["flow", "flowrun", "flow_run"].includes(normalized)) return "flow_run";
    if (["pipeline", "pipelinerun", "pipeline_run"].includes(normalized)) return "pipeline_run";
    if (["pbi_sync", "powerbi_sync", "power_bi_sync"].includes(normalized)) return "pbi_sync";
    return "";
}

function _alertOccurrenceEvidence(raw) {
    if (raw?.evidence && typeof raw.evidence === "object") return raw.evidence;
    if (raw?.evidence_json && typeof raw.evidence_json === "object") return raw.evidence_json;
    if (typeof raw?.evidence_json === "string") {
        try {
            const parsed = JSON.parse(raw.evidence_json);
            return parsed && typeof parsed === "object" ? parsed : {};
        } catch (_) {}
    }
    return {};
}

function _alertOccurrenceFocus(occurrence) {
    const raw = occurrence || {};
    const nested = raw.focus && typeof raw.focus === "object" ? raw.focus : {};
    const nestedRun = raw.run && typeof raw.run === "object" ? raw.run : {};
    const type = _normalizeOccurrenceFocusType(
        nested.type || nestedRun.type || raw.focus_type || raw.subject_type
        || raw.entity_type || raw.occurrence_type || raw.run_type
        || (raw.flow_run_id ? "flow_run" : raw.pipeline_run_id ? "pipeline_run" : "")
    );
    const id = _positiveInteger(
        nested.id ?? nestedRun.id ?? raw.focus_id ?? raw.subject_id ?? raw.entity_id
        ?? raw.run_id ?? raw.flow_run_id ?? raw.pipeline_run_id
    );
    return type && id ? { type, id } : null;
}

function _fallbackAlertOccurrences(action) {
    if (!action || typeof action !== "object") return [];
    const embedded = action.latest_occurrence || action.occurrence;
    if (embedded && _alertOccurrenceFocus(embedded)) return [embedded];

    const isPipeline = action.asset_type === "pipeline" || action.type === "pipeline_failed";
    const isFlow = action.asset_type === "flow" || action.type === "flow_failed";
    const flowRunId = _positiveInteger(action.flow_run_id ?? action.latest_flow_run_id);
    const pipelineRunId = _positiveInteger(action.pipeline_run_id ?? action.latest_pipeline_run_id);
    if (isFlow && flowRunId) {
        return [{
            occurrence_id: action.occurrence_id,
            focus_type: "flow_run",
            focus_id: flowRunId,
            status: action.status,
            observed_at: action.updated_at || action.created_at,
        }];
    }
    if (isPipeline && pipelineRunId) {
        return [{
            occurrence_id: action.occurrence_id,
            focus_type: "pipeline_run",
            focus_id: pipelineRunId,
            status: action.status,
            observed_at: action.updated_at || action.created_at,
        }];
    }
    return [];
}

function _normalizeAlertOccurrences(payload, action) {
    let rows = [];
    if (Array.isArray(payload)) rows = payload;
    else if (Array.isArray(payload?.occurrences)) rows = payload.occurrences;
    else if (Array.isArray(payload?.items)) rows = payload.items;
    else if (payload?.latest_occurrence) rows = [payload.latest_occurrence];

    if (!rows.length) rows = _fallbackAlertOccurrences(action);
    const currentRevision = _positiveInteger(
        payload?.current_evidence_revision ?? payload?.evidence_revision ?? action?.evidence_revision
    );
    const seen = new Set();
    const normalized = [];
    for (const raw of rows) {
        const focus = _alertOccurrenceFocus(raw);
        if (!focus) continue;
        const recordedEvidence = _alertOccurrenceEvidence(raw);
        const occurrenceId = _positiveInteger(raw.occurrence_id ?? raw.id);
        const key = `${focus.type}:${focus.id}:${occurrenceId || "none"}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const evidenceRevision = _positiveInteger(raw.evidence_revision);
        const explicitlyCurrent = typeof raw.is_current === "boolean"
            ? raw.is_current
            : raw.is_current === 0 || raw.is_current === 1
            ? Boolean(raw.is_current)
            : null;
        normalized.push({
            occurrence_id: occurrenceId,
            focus,
            status: String(raw.status || raw.run_status || recordedEvidence.status || "recorded"),
            observed_at: raw.observed_at || raw.detected_at || raw.finished_at || raw.created_at || null,
            label: String(raw.label || ""),
            summary: String(raw.summary || raw.message || ""),
            evidence_revision: evidenceRevision,
            is_current: explicitlyCurrent !== null
                ? explicitlyCurrent
                : currentRevision && evidenceRevision
                ? currentRevision === evidenceRevision
                : raw.superseded_at
                ? false
                : null,
            analysis_run_id: _positiveInteger(
                raw.analysis_run_id ?? raw.agent_run_id ?? raw.latest_analysis_run_id ?? raw.analysis?.id
            ),
        });
    }
    normalized.sort((left, right) =>
        String(right.observed_at || "").localeCompare(String(left.observed_at || ""))
    );
    return normalized.slice(0, 20);
}

function _alertOccurrenceStatusClass(status) {
    const normalized = String(status || "").toLowerCase();
    if (["failed", "error", "cancelled", "unknown"].includes(normalized)) return "is-failed";
    if (["succeeded", "completed"].includes(normalized)) return "is-succeeded";
    return "is-recorded";
}

function _alertOccurrenceLabel(occurrence) {
    if (occurrence.label && occurrence.label !== occurrence.summary) return occurrence.label;
    if (occurrence.focus.type === "flow_run") return `Flow run #${occurrence.focus.id}`;
    if (occurrence.focus.type === "pipeline_run") return `Pipeline run #${occurrence.focus.id}`;
    return `Power BI sync #${occurrence.focus.id}`;
}

function _alertOccurrencesHtml(actionId, occurrences, { fallback = false } = {}) {
    if (!occurrences.length) {
        return `
            <div class="alerts-occurrence-empty">
                <strong>No exact run occurrence is linked yet.</strong>
                <p>This alert keeps its deterministic evidence. Run analysis becomes available only when Metronome can pin it to one recorded Flow or Pipeline run.</p>
            </div>`;
    }
    return `
        ${fallback ? '<p class="alerts-occurrence-note">The occurrence service is not available yet; showing the exact run link already stored on this alert.</p>' : ""}
        <ol class="alerts-occurrence-list">
            ${occurrences.map((occurrence, index) => {
                const focus = occurrence.focus;
                const when = occurrence.observed_at ? formatDate(occurrence.observed_at) : "Time not recorded";
                const href = focus.type === "flow_run" ? `/flow-runs/${focus.id}` : "";
                const analyzable = ["flow_run", "pipeline_run"].includes(focus.type);
                const historical = occurrence.is_current === false;
                // Starting from an Alert must preserve the server-issued immutable
                // occurrence id. A fallback run link is useful for navigation, but
                // it is not a safe substitute for an exact Alert binding.
                const canStartAnalysis = analyzable
                    && Boolean(occurrence.occurrence_id)
                    && !historical;
                const analysisAvailable = analyzable
                    && Boolean(occurrence.analysis_run_id || canStartAnalysis);
                const analysisLabel = occurrence.analysis_run_id
                    ? historical ? "View historical analysis" : "View analysis"
                    : "Analyze run";
                const unavailableLabel = historical && analyzable
                    ? "No saved analysis"
                    : analyzable && !occurrence.occurrence_id
                    ? "Exact occurrence unavailable"
                    : "Recorded evidence";
                return `
                    <li class="alerts-occurrence-item ${_alertOccurrenceStatusClass(occurrence.status)}${historical ? " is-historical" : ""}"${index === 0 ? ' data-latest="true"' : ""}>
                        <div class="alerts-occurrence-copy">
                            <div><strong>${esc(_alertOccurrenceLabel(occurrence))}</strong>${historical ? '<span class="alerts-history-badge">Historical</span>' : index === 0 ? '<span class="alerts-latest-badge">Latest</span>' : ""}</div>
                            <span>${esc(occurrence.status.replaceAll("_", " "))} · ${esc(when)}</span>
                            ${occurrence.summary ? `<p>${esc(occurrence.summary)}</p>` : ""}
                            ${occurrence.evidence_revision ? `<small>Evidence revision ${occurrence.evidence_revision}</small>` : ""}
                        </div>
                        <div class="alerts-occurrence-actions">
                            ${href ? `<a class="btn-sm btn-outline" href="${esc(href)}">Open log</a>` : ""}
                            ${analysisAvailable ? `<button type="button" class="btn-sm btn-outline alerts-analyze-occurrence"
                                data-alert-analyze-occurrence
                                data-action-id="${actionId}"
                                data-focus-type="${focus.type}"
                                data-focus-id="${focus.id}"
                                ${occurrence.occurrence_id ? `data-occurrence-id="${occurrence.occurrence_id}"` : ""}
                                ${occurrence.analysis_run_id ? `data-analysis-run-id="${occurrence.analysis_run_id}"` : ""}
                                >
                                ${analysisLabel}
                            </button>` : `<span class="alerts-analysis-unavailable">${unavailableLabel}</span>`}
                        </div>
                    </li>`;
            }).join("")}
        </ol>`;
}

function _bindAlertOccurrenceControls(surface) {
    surface.querySelectorAll("[data-alert-analyze-occurrence]").forEach(button => {
        button.addEventListener("click", () => {
            const focus = {
                type: button.dataset.focusType,
                id: _positiveInteger(button.dataset.focusId),
            };
            if (!_validAIFocus(focus)) return;
            const actionId = _positiveInteger(button.dataset.actionId);
            const occurrenceId = _positiveInteger(button.dataset.occurrenceId);
            const analysisRunId = _positiveInteger(button.dataset.analysisRunId);
            const holder = surface.querySelector("[data-alert-analysis-result]");
            if (!holder || !actionId) return;
            if (analysisRunId) {
                _showAlertInvestigationRun(analysisRunId, holder, focus, actionId, occurrenceId);
            } else {
                _startAlertInvestigation(holder, focus, actionId, occurrenceId);
            }
        });
    });
}

async function _loadAlertOccurrences(actionId, expandRow) {
    const surface = expandRow?.querySelector(`[data-alert-analysis][data-action-id="${actionId}"]`);
    const container = surface?.querySelector("[data-alert-occurrences]");
    if (!surface || !container || surface.dataset.occurrencesState) return;
    surface.dataset.occurrencesState = "loading";
    container.innerHTML = '<div class="alerts-occurrence-loading"><span></span>Loading exact run occurrences…</div>';
    const action = (window._dashboardActions || []).find(item => Number(item.id) === Number(actionId));
    let payload = null;
    let fallback = false;
    try {
        payload = await api(`/api/actions/${actionId}/occurrences`);
    } catch (error) {
        fallback = true;
    }
    if (!surface.isConnected) return;
    const occurrences = _normalizeAlertOccurrences(payload, action);
    surface.dataset.occurrencesState = fallback ? "fallback" : "loaded";
    container.innerHTML = _alertOccurrencesHtml(actionId, occurrences, { fallback });
    _bindAlertOccurrenceControls(surface);
    const holder = surface.querySelector("[data-alert-analysis-result]");
    if (holder) _loadAutomaticAlertAnalysis(payload, holder, actionId);
}

function _loadAutomaticAlertAnalysis(payload, holder, actionId) {
    if (!holder?.isConnected) return;
    const runId = _positiveInteger(payload?.current_analysis_run_id);
    if (runId) {
        const generation = ++_alertAnalysisGeneration;
        holder.dataset.analysisGeneration = String(generation);
        _pollAutomaticAlertAnalysis(runId, holder, actionId, generation, 0);
        return;
    }
    const generation = ++_alertAnalysisGeneration;
    holder.dataset.analysisGeneration = String(generation);
    holder.className = "alerts-analysis-result ai-investigation";
    if (!["open", "acknowledged", "investigating"].includes(payload?.action_status)) {
        holder.innerHTML = `
            <div class="ai-result-meta"><span>Automatic review</span><span>Read-only</span><span>Inactive</span></div>
            <p class="ai-connection-note">This alert is no longer active, so Metronome will not queue a new assessment.</p>`;
        return;
    }
    holder.innerHTML = `
        <div class="ai-result-meta"><span>Automatic review</span><span>Read-only</span><span>Pending</span></div>
        <p class="ai-connection-note">This alert is waiting for its automatic assessment. The deterministic alert remains active while the local model is unavailable, busy, or still working.</p>`;
    setTimeout(
        () => _waitForAutomaticAlertAnalysis(holder, actionId, generation),
        5000
    );
}

async function _waitForAutomaticAlertAnalysis(holder, actionId, generation) {
    if (!holder?.isConnected || holder.dataset.analysisGeneration !== String(generation)) return;
    try {
        const payload = await api(`/api/actions/${actionId}/occurrences`);
        if (!holder.isConnected || holder.dataset.analysisGeneration !== String(generation)) return;
        if (!["open", "acknowledged", "investigating"].includes(payload?.action_status)) {
            holder.className = "alerts-analysis-result ai-investigation";
            holder.innerHTML = `
                <div class="ai-result-meta"><span>Automatic review</span><span>Read-only</span><span>Inactive</span></div>
                <p class="ai-connection-note">This alert is no longer active, so Metronome will not queue a new assessment.</p>`;
            return;
        }
        const runId = _positiveInteger(payload?.current_analysis_run_id);
        if (runId) {
            _pollAutomaticAlertAnalysis(runId, holder, actionId, generation, 0);
            return;
        }
    } catch (_) {
        // Keep the last honest pending state. Alert evidence remains usable.
    }
    setTimeout(
        () => _waitForAutomaticAlertAnalysis(holder, actionId, generation),
        ALERT_ANALYSIS_FRESHNESS_MS
    );
}

async function _pollAutomaticAlertAnalysis(runId, holder, actionId, generation, failureCount) {
    // A person may open an exact occurrence analysis while an older automatic
    // poll is sleeping. Never let that stale callback reclaim the shared panel.
    if (!holder?.isConnected || holder.dataset.analysisGeneration !== String(generation)) return;
    try {
        const run = await api(`/api/ai/operations/runs/${runId}`);
        if (!holder.isConnected || holder.dataset.analysisGeneration !== String(generation)) return;
        const sameAlert = Number(run.action_id) === Number(actionId)
            && run.focus_type === "alert"
            && Number(run.focus_id) === Number(actionId);
        if (!sameAlert) throw new Error("The stored assessment belongs to a different alert.");
        if (["queued", "running"].includes(run.status)) {
            holder.className = "alerts-analysis-result ai-investigation";
            holder.innerHTML = _aiProgressHtml(run, "Reviewing the complete Alert evidence…");
            setTimeout(
                () => _pollAutomaticAlertAnalysis(runId, holder, actionId, generation, 0),
                1800
            );
            return;
        }
        if (run.status === "completed") {
            holder.className = "alerts-analysis-result ai-investigation ai-investigation-complete";
            holder.innerHTML = _aiResultHtml(run);
            const staleness = _aiAnalysisStaleness(run);
            if (!staleness.stale) {
                setTimeout(
                    () => _pollAutomaticAlertAnalysis(runId, holder, actionId, generation, 0),
                    ALERT_ANALYSIS_FRESHNESS_MS
                );
            } else if (!["alert_resolved", "alert_expected"].includes(run.superseded_reason)) {
                setTimeout(
                    () => _waitForAutomaticAlertAnalysis(holder, actionId, generation),
                    ALERT_ANALYSIS_FRESHNESS_MS
                );
            }
            return;
        }
        holder.className = "alerts-analysis-result ai-investigation ai-investigation-failed";
        holder.innerHTML = `
            <h4>Automatic assessment unavailable</h4>
            <p>${esc(run.error || "The local model did not complete this review.")}</p>
            <p>The deterministic alert remains active. Automatic retries are bounded and never change or suppress the alert.</p>`;
        setTimeout(
            () => _waitForAutomaticAlertAnalysis(holder, actionId, generation),
            ALERT_ANALYSIS_FRESHNESS_MS
        );
    } catch (error) {
        if (!holder?.isConnected || holder.dataset.analysisGeneration !== String(generation)) return;
        const delays = [3000, 7000, 15000];
        const nextFailureCount = failureCount + 1;
        holder.className = "alerts-analysis-result ai-investigation";
        holder.innerHTML = `
            <div class="ai-result-meta"><span>Automatic review</span><span>Read-only</span><span>Unavailable</span></div>
            <p class="ai-connection-note">${esc(error.message)} The deterministic alert remains active while Metronome reconnects.</p>`;
        setTimeout(
            () => _pollAutomaticAlertAnalysis(runId, holder, actionId, generation, nextFailureCount),
            delays[Math.min(nextFailureCount - 1, delays.length - 1)]
        );
    }
}

function _setAlertAnalysisBusy(holder, busy) {
    const surface = holder.closest("[data-alert-analysis]");
    surface?.querySelectorAll("[data-alert-analyze-occurrence]").forEach(button => {
        button.disabled = busy;
    });
}

function _markAlertOccurrenceAnalyzed(holder, occurrenceId, focus, runId) {
    const surface = holder.closest("[data-alert-analysis]");
    if (!surface) return;
    const button = [...surface.querySelectorAll("[data-alert-analyze-occurrence]")].find(item => {
        const sameOccurrence = occurrenceId
            ? _positiveInteger(item.dataset.occurrenceId) === occurrenceId
            : true;
        return sameOccurrence
            && item.dataset.focusType === focus.type
            && _positiveInteger(item.dataset.focusId) === Number(focus.id);
    });
    if (!button) return;
    button.dataset.analysisRunId = String(runId);
    button.textContent = "View analysis";
}

function _alertAnalysisQuestion(focus) {
    return focus.type === "flow_run"
        ? "Explain this exact Flow alert occurrence: what failed, what completed, and the safest next step."
        : "Explain this exact Pipeline alert occurrence: what failed, what completed, and the safest next step.";
}

async function _createAlertInvestigation(focus, actionId, occurrenceId) {
    const linkedBody = {
        question: _alertAnalysisQuestion(focus),
        focus: { type: focus.type, id: Number(focus.id) },
        action_id: actionId,
    };
    if (occurrenceId) linkedBody.occurrence_id = occurrenceId;
    // Alert-originated analysis fails closed if the server cannot preserve its
    // alert/occurrence linkage. Only explicit run-history shortcuts may create
    // a standalone analysis.
    return apiPostJson("/api/ai/operations/runs", linkedBody);
}

async function _startAlertInvestigation(holder, focus, actionId, occurrenceId) {
    if (!_validAIFocus(focus) || !holder?.isConnected) return;
    const generation = ++_alertAnalysisGeneration;
    holder.dataset.analysisGeneration = String(generation);
    delete holder.dataset.renderedAnalysisRunId;
    holder.className = "alerts-analysis-result ai-investigation";
    holder.innerHTML = _aiProgressHtml({ status: "queued", steps: [] });
    _setAlertAnalysisBusy(holder, true);
    try {
        const run = await _createAlertInvestigation(focus, actionId, occurrenceId);
        if (!holder.isConnected || holder.dataset.analysisGeneration !== String(generation)) return;
        if (!_runMatchesAIFocus(run, focus) || !_positiveInteger(run.id)) {
            throw new Error("The server returned analysis for a different run.");
        }
        _pollAlertInvestigation(Number(run.id), holder, focus, actionId, occurrenceId, generation, 0);
    } catch (error) {
        if (!holder.isConnected || holder.dataset.analysisGeneration !== String(generation)) return;
        holder.className = "alerts-analysis-result ai-investigation ai-investigation-failed";
        holder.innerHTML = `<h4>Analysis unavailable</h4><p>${esc(error.message)}. The alert and selected run were not changed.</p><button type="button" class="btn-sm btn-outline alerts-retry-analysis">Retry analysis</button>`;
        holder.querySelector(".alerts-retry-analysis")?.addEventListener("click", () =>
            _startAlertInvestigation(holder, focus, actionId, occurrenceId)
        );
        _setAlertAnalysisBusy(holder, false);
    }
}

function _showAlertInvestigationRun(runId, holder, focus, actionId, occurrenceId) {
    if (!_validAIFocus(focus) || !holder?.isConnected) return;
    const generation = ++_alertAnalysisGeneration;
    holder.dataset.analysisGeneration = String(generation);
    delete holder.dataset.renderedAnalysisRunId;
    holder.className = "alerts-analysis-result ai-investigation";
    holder.innerHTML = _aiProgressHtml({ status: "queued", steps: [] });
    _setAlertAnalysisBusy(holder, true);
    _pollAlertInvestigation(runId, holder, focus, actionId, occurrenceId, generation, 0);
}

async function _pollAlertInvestigation(
    runId, holder, expectedFocus, actionId, occurrenceId, generation, failureCount
) {
    if (!holder?.isConnected || holder.dataset.analysisGeneration !== String(generation)) return;
    try {
        const run = await api(`/api/ai/operations/runs/${runId}`);
        if (!holder.isConnected || holder.dataset.analysisGeneration !== String(generation)) return;
        if (!_runMatchesAIFocus(run, expectedFocus)) {
            throw new Error("The stored analysis does not match this exact occurrence.");
        }
        if (["queued", "running"].includes(run.status)) {
            holder.innerHTML = _aiProgressHtml(run);
            setTimeout(
                () => _pollAlertInvestigation(
                    runId, holder, expectedFocus, actionId, occurrenceId, generation, 0
                ),
                1800
            );
            return;
        }
        _setAlertAnalysisBusy(holder, false);
        if (run.status === "completed") {
            const staleness = _aiAnalysisStaleness(run);
            const alreadyRendered = holder.dataset.renderedAnalysisRunId === String(runId);
            if (!alreadyRendered || staleness.stale) {
                holder.className = "alerts-analysis-result ai-investigation ai-investigation-complete";
                holder.innerHTML = _aiResultHtml(run);
                holder.dataset.renderedAnalysisRunId = String(runId);
            }
            _markAlertOccurrenceAnalyzed(holder, occurrenceId, expectedFocus, runId);
            if (!staleness.stale) {
                // Revalidate a visible recommendation against the durable run.
                // The holder can remain in the DOM while its Alert row is collapsed,
                // so continuing here also prevents an unchecked recommendation from
                // resurfacing when that row is opened again.
                setTimeout(
                    () => _pollAlertInvestigation(
                        runId, holder, expectedFocus, actionId, occurrenceId, generation, 0
                    ),
                    ALERT_ANALYSIS_FRESHNESS_MS
                );
            }
            return;
        }
        holder.className = "alerts-analysis-result ai-investigation ai-investigation-failed";
        const historical = _aiAnalysisStaleness(run).stale;
        holder.innerHTML = `<h4>${run.status === "cancelled" ? "Analysis cancelled" : "Analysis unavailable"}</h4><p>${esc(run.error || "The analysis did not complete. The alert and run were not changed.")}</p>${historical ? '<p>This is historical evidence. Analyze the latest occurrence instead of retrying this snapshot.</p>' : '<button type="button" class="btn-sm btn-outline alerts-retry-analysis">Retry analysis</button>'}`;
        if (!historical) {
            holder.querySelector(".alerts-retry-analysis")?.addEventListener("click", () =>
                _startAlertInvestigation(holder, expectedFocus, actionId, occurrenceId)
            );
        }
    } catch (error) {
        if (!holder?.isConnected || holder.dataset.analysisGeneration !== String(generation)) return;
        const permanent = Number.isInteger(error.status)
            && error.status < 500
            && ![408, 429].includes(error.status);
        if (permanent || !Number.isInteger(error.status)) {
            _setAlertAnalysisBusy(holder, false);
            holder.className = "alerts-analysis-result ai-investigation ai-investigation-failed";
            holder.innerHTML = `<h4>Analysis unavailable</h4><p>${esc(error.message)}. The alert and run were not changed.</p><button type="button" class="btn-sm btn-outline alerts-retry-analysis">Run a new analysis</button>`;
            holder.querySelector(".alerts-retry-analysis")?.addEventListener("click", () =>
                _startAlertInvestigation(holder, expectedFocus, actionId, occurrenceId)
            );
            return;
        }
        const delays = [2000, 5000, 10000];
        const nextFailureCount = failureCount + 1;
        holder.innerHTML = _aiProgressHtml(
            { status: "running", steps: [] },
            "Connection interrupted; server-side analysis may still be running. Retrying."
        );
        setTimeout(
            () => _pollAlertInvestigation(
                runId, holder, expectedFocus, actionId, occurrenceId,
                generation, nextFailureCount
            ),
            delays[Math.min(nextFailureCount - 1, delays.length - 1)]
        );
    }
}

function _validAIFocus(focus) {
    return focus
        && ["flow_run", "pipeline_run"].includes(focus.type)
        && Number.isInteger(Number(focus.id))
        && Number(focus.id) > 0;
}

function _aiFocusLabel(focus) {
    return `${focus.type === "flow_run" ? "Flow" : "Pipeline"} run #${Number(focus.id)}`;
}

function _sameAIFocus(left, right) {
    return _validAIFocus(left)
        && _validAIFocus(right)
        && left.type === right.type
        && Number(left.id) === Number(right.id);
}

function _runMatchesAIFocus(run, focus) {
    return Boolean(run) && _sameAIFocus(
        { type: run.focus_type, id: Number(run.focus_id) },
        focus
    );
}

function _setAIInvestigatorFocus(focus, { resetMessages = true } = {}) {
    if (!_validAIFocus(focus)) return false;
    _aiFocus = { type: focus.type, id: Number(focus.id) };
    _aiFocusGeneration += 1;
    sessionStorage.setItem("ai_operations_focus", JSON.stringify(_aiFocus));
    const strip = document.getElementById("ai-focus-strip");
    strip.hidden = false;
    strip.innerHTML = `<strong>${esc(_aiFocusLabel(_aiFocus))}</strong><span>Read-only · exact run evidence</span>`;
    const input = document.getElementById("ai-chat-input");
    const send = document.getElementById("ai-chat-send");
    input.disabled = false;
    input.placeholder = `Ask about ${_aiFocusLabel(_aiFocus)}`;
    send.disabled = false;
    document.getElementById("ai-chat-quick").style.display = "flex";
    if (resetMessages) {
        document.getElementById("ai-chat-messages").innerHTML = `
            <div class="ai-msg assistant">
                <p><strong>${esc(_aiFocusLabel(_aiFocus))}</strong> is pinned. I can inspect this run only. Recommendations are text—not executable controls.</p>
            </div>`;
    }
    return true;
}

function openAIInvestigator(focus, question = "") {
    if ((_aiActiveRunId || _aiCreatePending) && !_sameAIFocus(focus, _aiFocus)) {
        toggleAIChat(true);
        toast("An investigation is already running. Let it finish before switching runs.");
        return;
    }
    if ((_aiActiveRunId || _aiCreatePending) && _sameAIFocus(focus, _aiFocus)) {
        toggleAIChat(true);
        return;
    }
    if (!_setAIInvestigatorFocus(focus)) return;
    clearTimeout(_aiPollTimer);
    _aiActiveRunId = null;
    sessionStorage.removeItem("ai_operations_run_id");
    toggleAIChat(true);
    if (question) {
        const input = document.getElementById("ai-chat-input");
        input.value = question;
        sendAIChat();
    }
}

function _restoreAIInvestigation() {
    let focus = null;
    try { focus = JSON.parse(sessionStorage.getItem("ai_operations_focus") || "null"); }
    catch (_) {}
    if (!_validAIFocus(focus)) return;
    _setAIInvestigatorFocus(focus);
    const runId = Number(sessionStorage.getItem("ai_operations_run_id"));
    if (!Number.isInteger(runId) || runId <= 0) return;
    _aiActiveRunId = runId;
    const holder = document.createElement("div");
    holder.className = "ai-msg assistant ai-investigation";
    holder.innerHTML = _aiProgressHtml({ status: "queued", steps: [] });
    document.getElementById("ai-chat-messages").appendChild(holder);
    // With no global launcher, a deliberately persisted contextual analysis
    // must restore visibly after a reload instead of continuing off-screen.
    toggleAIChat(true);
    _pollAIInvestigation(runId, holder, { ..._aiFocus }, _aiFocusGeneration);
}

function _consumeAIInvestigationDeepLink() {
    const params = new URLSearchParams(location.search);
    const type = params.get("investigate");
    const id = Number(params.get("subject_id"));
    if (!_validAIFocus({ type, id })) return;
    history.replaceState(null, "", `${location.pathname}${location.hash}`);
    openAIInvestigator(
        { type, id },
        type === "flow_run"
            ? "Explain this Flow run's current recorded state, what completed, and the safest next step."
            : "Explain what happened in this Pipeline run, what completed, and the safest next step."
    );
}

function _aiStepLabel(name) {
    return ({
        get_flow_run: "Reading Flow run",
        get_flow_run_events: "Reading run events",
        get_flow_run_artifacts: "Checking artifacts",
        compare_flow_runs: "Comparing prior run",
        get_pipeline_run: "Reading Pipeline run",
        get_pipeline_flow_run: "Reading linked Flow run",
        get_pipeline_flow_run_events: "Reading linked Flow events",
        get_pipeline_flow_run_artifacts: "Checking linked Flow artifacts",
        submit_agent_result: "Preparing assessment",
    })[name] || "Reading recorded evidence";
}

function _aiProgressHtml(run, connectionMessage = "") {
    const steps = run.steps || [];
    const rows = steps.length
        ? steps.map(step => `<li class="ai-step ai-step-${esc(step.status)}"><span></span>${esc(_aiStepLabel(step.tool_name))}<small>${esc(step.status)}</small></li>`).join("")
        : '<li class="ai-step ai-step-running"><span></span>Waiting for the investigator<small>queued</small></li>';
    return `
        <div class="ai-run-progress">
            <strong>${run.status === "queued" ? "Queued" : "Investigating"}</strong>
            <ul>${rows}</ul>
            ${connectionMessage ? `<p class="ai-connection-note">${esc(connectionMessage)}</p>` : ""}
        </div>`;
}

function _aiEvidenceHref(item) {
    const deep = String(item?.deep_link || "");
    if (/^\/flow-runs\/\d+$/.test(deep)) return deep;
    if (item?.entity_type === "flow_run" && /^\d+$/.test(String(item.entity_id))) {
        return `/flow-runs/${item.entity_id}`;
    }
    return "";
}

function _aiEvidenceLinks(refs, evidenceMap) {
    return (refs || []).map(ref => {
        const item = evidenceMap.get(ref);
        if (!item) return `<span class="ai-evidence-missing">${esc(ref)}</span>`;
        const href = _aiEvidenceHref(item);
        return href
            ? `<a class="ai-evidence-chip" href="${esc(href)}">${esc(item.label)}</a>`
            : `<span class="ai-evidence-chip">${esc(item.label)}</span>`;
    }).join("");
}

function _aiLimitWords(value, limit) {
    const words = String(value || "").trim().split(/\s+/).filter(Boolean);
    if (words.length <= limit) return words.join(" ");
    return `${words.slice(0, limit).join(" ")}…`;
}

function _aiCompactSummary(result, { stale = false } = {}) {
    const recommendation = (result?.recommendations || [])[0] || {};
    const legacyImpact = (result?.observed_facts || [])[0]?.statement;
    const suggested = stale
        ? "Hidden because this analysis is historical. Analyze the latest occurrence before acting."
        : [recommendation.title, recommendation.rationale].filter(Boolean).join(" — ")
            || "No operational action is recommended.";
    // Fixed per-section budgets keep legacy results compact too. New model
    // results are additionally rejected server-side when the combined total
    // exceeds 100 words.
    return {
        whatHappened: _aiLimitWords(
            result?.conclusion || "No conclusion was returned.", 40
        ),
        impact: _aiLimitWords(
            result?.impact || legacyImpact || "The downstream impact is not recorded.", 25
        ),
        suggestedAction: _aiLimitWords(suggested, 35),
    };
}

function _aiAnalysisStaleness(run) {
    const analysisRevision = _positiveInteger(
        run?.action_evidence_revision ?? run?.alert_evidence_revision
        ?? run?.evidence_revision ?? run?.result?.evidence_revision
    );
    const currentRevision = _positiveInteger(run?.current_alert_evidence_revision);
    const revisionChanged = Boolean(
        analysisRevision && currentRevision && analysisRevision !== currentRevision
    );
    const stale = Boolean(
        run?.superseded_at || run?.superseded || run?.stale
        || run?.is_current === false || run?.is_current === 0
        || run?.recommendations_current === false || revisionChanged
    );
    if (!stale) return { stale: false, reason: "" };
    const rawReason = String(
        run?.superseded_reason
        || run?.reason
        || (revisionChanged
            ? `Alert evidence advanced from revision ${analysisRevision} to ${currentRevision}.`
            : "Newer alert evidence or analysis is available.")
    );
    const reason = ({
        alert_evidence_changed: "Newer evidence was recorded for this alert.",
        alert_context_changed: "The operational evidence for this alert changed.",
        alert_resolved: "The alert was resolved after this analysis.",
        alert_expected: "The alert was accepted as expected after this analysis.",
    })[rawReason] || rawReason;
    return { stale: true, reason };
}

function _aiResultHtml(run) {
    const result = run.result;
    if (!result) return '<p class="ai-connection-note">The investigation completed without a structured result.</p>';
    const staleness = _aiAnalysisStaleness(run);
    const evidenceMap = new Map((run.evidence || []).map(item => [item.reference, item]));
    const summary = _aiCompactSummary(result, staleness);
    const evidence = [...evidenceMap.values()].map(item => {
        const href = _aiEvidenceHref(item);
        const label = `${item.label} · observed ${formatDate(item.observed_at)}`;
        return `<li>${href ? `<a href="${esc(href)}">${esc(label)}</a>` : esc(label)}</li>`;
    }).join("");
    const alertAssessment = result.alert_assessment
        ? `<span>Alert ${esc(String(result.alert_assessment).replaceAll("_", " "))}</span>`
        : "";
    const diagnosis = result.diagnosis_type && result.diagnosis_type !== "insufficient_evidence"
        ? `<span>${esc(String(result.diagnosis_type).replaceAll("_", " "))}</span>`
        : "";
    const paragraph = `<strong>What happened:</strong> ${esc(summary.whatHappened)} `
        + `<strong>Impact:</strong> ${esc(summary.impact)} `
        + `<strong>Suggested action:</strong> ${esc(summary.suggestedAction)}`;
    return `
        <div class="ai-result-meta"><span>${run.provider_mode === "mock" ? "Deterministic preview" : esc(run.model)}</span><span>Read-only</span>${alertAssessment}${diagnosis}${staleness.stale ? "<span>Historical</span>" : ""}<span>${esc(result.confidence)} confidence</span></div>
        ${staleness.stale ? `<div class="ai-stale-analysis" role="status"><strong>Stale analysis</strong><span>${esc(staleness.reason)} Recommendations from this snapshot are hidden.</span></div>` : ""}
        ${run.provider_mode === "mock" ? '<p class="ai-mock-note">Local AI is not connected. This preview contains deterministic Metronome facts and preflight only.</p>' : ""}
        <section class="ai-result-section ai-result-paragraph${staleness.stale ? " ai-result-stale-recommendations" : ""}"><p>${paragraph}</p></section>
        <details class="ai-evidence-details"><summary>Evidence (${evidenceMap.size})</summary><ul>${evidence}</ul></details>`;
}

function _finishAIInvestigationInput() {
    const input = document.getElementById("ai-chat-input");
    input.disabled = !_aiFocus;
    document.getElementById("ai-chat-send").disabled = !_aiFocus;
    document.getElementById("ai-chat-quick").style.display = _aiFocus ? "flex" : "none";
}

function _revalidateCompletedAIInvestigation(runId, holder, expectedFocus) {
    if (!holder?.isConnected || holder.dataset.analysisRunId !== String(runId)) return;
    setTimeout(async () => {
        if (!holder?.isConnected || holder.dataset.analysisRunId !== String(runId)) return;
        try {
            const run = await api(`/api/ai/operations/runs/${runId}`);
            if (!holder.isConnected
                    || holder.dataset.analysisRunId !== String(runId)
                    || !_runMatchesAIFocus(run, expectedFocus)
                    || run.status !== "completed") return;
            holder.innerHTML = _aiResultHtml(run);
            if (!_aiAnalysisStaleness(run).stale && run.action_id) {
                _revalidateCompletedAIInvestigation(runId, holder, expectedFocus);
            }
        } catch (_) {
            // A transient read failure must not replace the last durable result.
            // Try again while the same result surface is still mounted.
            _revalidateCompletedAIInvestigation(runId, holder, expectedFocus);
        }
    }, ALERT_ANALYSIS_FRESHNESS_MS);
}

async function _pollAIInvestigation(runId, holder, expectedFocus, focusGeneration) {
    if (_aiActiveRunId !== runId
            || focusGeneration !== _aiFocusGeneration
            || !_sameAIFocus(expectedFocus, _aiFocus)) return;
    try {
        const run = await api(`/api/ai/operations/runs/${runId}`);
        if (_aiActiveRunId !== runId
                || focusGeneration !== _aiFocusGeneration
                || !_sameAIFocus(expectedFocus, _aiFocus)) return;
        if (!_runMatchesAIFocus(run, expectedFocus)) {
            sessionStorage.removeItem("ai_operations_run_id");
            _aiActiveRunId = null;
            holder.className = "ai-msg assistant ai-investigation ai-investigation-failed";
            holder.innerHTML = "<p>The stored investigation does not match the pinned run. Start a new investigation from the run itself.</p>";
            _finishAIInvestigationInput();
            return;
        }
        _aiPollFailures = 0;
        if (["queued", "running"].includes(run.status)) {
            holder.innerHTML = _aiProgressHtml(run);
            _aiPollTimer = setTimeout(
                () => _pollAIInvestigation(runId, holder, expectedFocus, focusGeneration),
                1800
            );
            return;
        }
        _aiActiveRunId = null;
        clearTimeout(_aiPollTimer);
        if (run.status === "completed") {
            holder.className = "ai-msg assistant ai-investigation ai-investigation-complete";
            holder.innerHTML = _aiResultHtml(run);
            holder.dataset.analysisRunId = String(runId);
            if (run.action_id && !_aiAnalysisStaleness(run).stale) {
                _revalidateCompletedAIInvestigation(runId, holder, expectedFocus);
            }
        } else {
            sessionStorage.removeItem("ai_operations_run_id");
            holder.className = "ai-msg assistant ai-investigation ai-investigation-failed";
            holder.innerHTML = `<h4>${run.status === "cancelled" ? "Investigation cancelled" : "Investigation unavailable"}</h4><p>${esc(run.error || "The investigation did not complete. Run records were not changed.")}</p>${(run.evidence || []).length ? `<details><summary>Evidence collected before failure</summary><ul>${run.evidence.map(item => `<li>${esc(item.label)}</li>`).join("")}</ul></details>` : ""}<button type="button" class="btn-sm btn-outline ai-retry-analysis">Retry investigation</button>`;
            holder.querySelector(".ai-retry-analysis")?.addEventListener("click", () => {
                holder.remove();
                const input = document.getElementById("ai-chat-input");
                input.value = "Re-run the read-only investigation and explain the safest next step.";
                sendAIChat();
            });
        }
        _finishAIInvestigationInput();
        document.getElementById("ai-chat-messages").scrollTop = document.getElementById("ai-chat-messages").scrollHeight;
    } catch (err) {
        if (_aiActiveRunId !== runId
                || focusGeneration !== _aiFocusGeneration
                || !_sameAIFocus(expectedFocus, _aiFocus)) return;
        const permanent = Number.isInteger(err.status)
            && err.status < 500
            && ![408, 429].includes(err.status);
        if (permanent) {
            sessionStorage.removeItem("ai_operations_run_id");
            _aiActiveRunId = null;
            holder.className = "ai-msg assistant ai-investigation ai-investigation-failed";
            holder.innerHTML = `<p>${esc(err.message)} Start a new read-only investigation from the selected run.</p>`;
            _finishAIInvestigationInput();
            return;
        }
        _aiPollFailures += 1;
        const delays = [2000, 5000, 10000];
        holder.innerHTML = _aiProgressHtml(
            { status: "running", steps: [] },
            "Connection interrupted; the server-side investigation may still be running. Retrying."
        );
        _aiPollTimer = setTimeout(
            () => _pollAIInvestigation(runId, holder, expectedFocus, focusGeneration),
            delays[Math.min(_aiPollFailures - 1, delays.length - 1)]
        );
    }
}

async function sendAIChat() {
    const input = document.getElementById("ai-chat-input");
    const msg = input.value.trim();
    if (!msg || !_validAIFocus(_aiFocus) || _aiActiveRunId || _aiCreatePending) return;
    const requestedFocus = { ..._aiFocus };
    const focusGeneration = _aiFocusGeneration;
    _aiCreatePending = true;

    const messages = document.getElementById("ai-chat-messages");
    const userEl = document.createElement("div");
    userEl.className = "ai-msg user";
    userEl.textContent = msg;
    messages.appendChild(userEl);
    input.value = "";
    input.style.height = "auto";
    input.disabled = true;
    document.getElementById("ai-chat-send").disabled = true;
    document.getElementById("ai-chat-quick").style.display = "none";

    const holder = document.createElement("div");
    holder.className = "ai-msg assistant ai-investigation";
    holder.innerHTML = _aiProgressHtml({ status: "queued", steps: [] });
    messages.appendChild(holder);
    messages.scrollTop = messages.scrollHeight;

    try {
        const run = await apiPostJson("/api/ai/operations/runs", {
            question: msg,
            focus: { type: requestedFocus.type, id: Number(requestedFocus.id) },
        });
        if (focusGeneration !== _aiFocusGeneration
                || !_sameAIFocus(requestedFocus, _aiFocus)) return;
        if (!_runMatchesAIFocus(run, requestedFocus) || !Number.isInteger(Number(run.id))) {
            throw new Error("The server returned an investigation for a different run.");
        }
        _aiActiveRunId = Number(run.id);
        sessionStorage.setItem("ai_operations_run_id", String(_aiActiveRunId));
        _pollAIInvestigation(
            _aiActiveRunId, holder, requestedFocus, focusGeneration
        );
    } catch (err) {
        if (focusGeneration !== _aiFocusGeneration) return;
        holder.className = "ai-msg assistant ai-investigation ai-investigation-failed";
        holder.innerHTML = `<p>Investigator unavailable: ${esc(err.message)}. The selected run was not changed.</p>`;
        _aiActiveRunId = null;
        sessionStorage.removeItem("ai_operations_run_id");
        _finishAIInvestigationInput();
    } finally {
        if (focusGeneration === _aiFocusGeneration) _aiCreatePending = false;
    }
}


// ── AI Report Risk (Dependencies detail) ──

async function renderAIReportRisk(reportId) {
    const container = document.getElementById("ai-risk-slot");
    if (!container) return;
    container.innerHTML = '<div class="ai-loading"><div class="ai-spinner"></div>Assessing risk...</div>';
    try {
        const data = await api(`/api/ai/report-risk/${reportId}`);
        container.innerHTML = `
            <div class="ai-risk-card">
                <div class="ai-risk-header">
                    <span class="risk-dot risk-${data.risk_level}"></span>
                    <h3>AI Risk Assessment</h3>
                </div>
                <div class="ai-risk-text ai-content">${renderMd(data.assessment)}</div>
            </div>
        `;
    } catch (err) {
        container.innerHTML = "";
    }
}


// ── AI Suggestions (Issues page) ──

async function renderAISuggestions() {
    const container = document.getElementById("ai-suggestions-slot");
    if (!container) return;
    container.innerHTML = '<div class="ai-loading"><div class="ai-spinner"></div>Generating suggestions...</div>';
    try {
        const data = await api("/api/ai/suggestions");
        const priorityDot = (p) => `<span class="risk-dot risk-${p}"></span>`;
        container.innerHTML = `
            <div class="ai-suggestions-card">
                <div class="ai-suggestions-header">AI Suggestions</div>
                ${data.suggestions.map(s => `
                    <div class="ai-suggestion-item">
                        <div class="ai-suggestion-priority">${priorityDot(s.priority)}</div>
                        <div class="ai-suggestion-body">
                            <h4>${s.title}</h4>
                            <p>${s.description}</p>
                        </div>
                    </div>
                `).join("")}
            </div>
        `;
    } catch (err) {
        container.innerHTML = "";
    }
}


// ── Init ──

function getInitialPage() {
    // Support hash-based routing: /#sources, /#reports, etc.
    if (location.hash && location.hash.length > 1) {
        let page = location.hash.substring(1);
        if (pageAliases[page]) page = pageAliases[page];
        if (pages[page] || _settingsSectionOf(page) !== null) return page;
    }
    // Support path-based routing: /sources, /reports, etc.
    let path = location.pathname.replace(/^\/+/, "");
    if (pageAliases[path]) path = pageAliases[path];
    if (path && (pages[path] || _settingsSectionOf(path) !== null)) return path;
    return "dashboard";
}

function _isLocal() {
    return window._currentUser && window._currentUser.is_local;
}

function _showConnectedUser(user) {
    const el = document.getElementById("connected-user");
    if (!el) return;
    const title = [user.hostname, user.ip].filter(Boolean).join(" - ");
    const name = user.name || (user.is_host ? "Host PC" : "");
    el.title = user.is_host
        ? "This is the host PC: it manages Users and can change every Flow. Click to switch user."
        : (title ? `Connected from ${title}` : "");
    el.innerHTML = user.is_host
        ? `<button type="button" class="connected-user-switch" id="connected-user-switch"><span class="user-name">${esc(name)}</span>${user.name ? '<span class="user-local">Host PC</span>' : ""}</button>`
        : `<span class="user-name">${esc(name)}</span>`;
    document.getElementById("connected-user-switch")?.addEventListener("click", () => _showRegistrationModal(user));
}

function _applyAccessUi(user) {
    const refreshLink = document.getElementById("nav-refresh-schedule");
    const updateBtn = document.getElementById("btn-update-app");
    if (refreshLink) refreshLink.style.display = "";
    if (updateBtn) updateBtn.style.display = "";
    // Premium Viewers is a section of Settings now (always offered in its
    // rail); it is still redrawn once the user is known, as its page was.
    if (currentPage === "settings" && settingsState.section === "premiumviewers") {
        navigate("premiumviewers");
    }
}

const _HOST_WITHOUT_USER_KEY = "metronome.hostWithoutUser";

function _hostChoseNoUser() {
    try { return localStorage.getItem(_HOST_WITHOUT_USER_KEY) === "1"; } catch (_) { return false; }
}

// Everyone picks who they are from Users; the choice binds this browser and IP.
// Only the host PC may skip the choice or switch later.
async function _showRegistrationModal(me) {
    if (document.querySelector(".register-overlay")) return;
    const overlay = document.createElement("div");
    overlay.className = "register-overlay";
    overlay.innerHTML = `<div class="register-modal" role="dialog" aria-modal="true" aria-labelledby="register-title" aria-describedby="register-help">
            <h2 id="register-title">Welcome to Metronome</h2>
            <p id="register-help">Loading users…</p>
            <div id="register-body"></div>
        </div>`;
    document.body.appendChild(overlay);
    const help = overlay.querySelector("#register-help");
    const body = overlay.querySelector("#register-body");
    let people = [];
    try {
        people = await api("/api/people");
    } catch (error) {
        help.textContent = `Could not load users. ${error.message}`;
        body.innerHTML = '<button type="button" id="register-retry">Try again</button>';
        body.querySelector("#register-retry").onclick = () => { overlay.remove(); _showRegistrationModal(me); };
        body.querySelector("#register-retry").focus();
        return;
    }
    const skip = me.is_host
        ? `<button type="button" class="register-secondary" id="register-skip">${me.name ? "Keep current user" : "Continue as host PC"}</button>`
        : "";
    if (!people.length) {
        help.textContent = me.is_host
            ? "No users exist yet. Continue as the host PC, then add your team in Users."
            : "No users exist yet. Ask the host PC to add you in Users, then reload this page.";
        body.innerHTML = skip;
    } else {
        help.textContent = me.is_host
            ? "This is the host PC. Choose who is using it, or continue as the host PC. The host PC can change every Flow either way."
            : "Choose your name. Flows you create are assigned to you. This computer stays signed in as you; only the host PC can change that.";
        body.innerHTML = `<label class="register-label" for="register-person">I am</label>
            <select id="register-person"><option value="">Choose your user…</option>${people.map(person =>
                `<option value="${person.id}" ${person.id === me.person_id ? "selected" : ""}>${esc(person.name)} (${esc(person.role)})</option>`).join("")}</select>
            <p class="register-error" id="register-error" role="alert"></p>
            <button type="button" id="register-submit">Continue</button>${skip}`;
    }
    const select = body.querySelector("#register-person");
    const btn = body.querySelector("#register-submit");
    const error = body.querySelector("#register-error");
    const finish = user => {
        window._currentUser = user;
        _showConnectedUser(user);
        _applyAccessUi(user);
        overlay.remove();
        // These pages show what belongs to the person just chosen.
        if (["dashboard", "flows", "users"].includes(currentPage)) navigate(currentPage);
    };
    body.querySelector("#register-skip")?.addEventListener("click", () => {
        if (!me.person_id) try { localStorage.setItem(_HOST_WITHOUT_USER_KEY, "1"); } catch (_) {}
        finish(me);
    });
    if (!select) { body.querySelector("button")?.focus(); return; }

    async function doRegister() {
        const personId = Number(select.value);
        if (!personId) { error.textContent = "Choose your user to continue."; select.focus(); return; }
        error.textContent = "";
        btn.disabled = true;
        select.disabled = true;
        btn.textContent = "Signing in…";
        try {
            const response = await fetch("/api/register", {
                method: "POST",
                headers: apiHeaders({ "Content-Type": "application/json" }),
                body: JSON.stringify({ person_id: personId, client_key: _getClientKey() }),
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(payload.detail || `API error: ${response.status}`);
            try { localStorage.removeItem(_HOST_WITHOUT_USER_KEY); } catch (_) {}
            finish(payload);
        } catch (err) {
            btn.disabled = false;
            select.disabled = false;
            btn.textContent = "Continue";
            error.textContent = `Could not sign in. ${err.message}`;
            select.focus();
        }
    }

    btn.addEventListener("click", doRegister);
    select.addEventListener("keydown", e => { if (e.key === "Enter") doRegister(); });
    setTimeout(() => select.focus(), 50);
}

function updateThemeIcon() {
    const btn = document.getElementById("theme-toggle");
    if (!btn) return;
    const html = document.documentElement;
    const isDark = html.classList.contains("dark") ||
        (!html.classList.contains("light") && window.matchMedia("(prefers-color-scheme: dark)").matches);
    btn.innerHTML = isDark ? "&#9788;" : "&#9790;";
    btn.title = isDark ? "Switch to light mode" : "Switch to dark mode";
}

document.addEventListener("DOMContentLoaded", () => {
    bindEmailProfileSchedules();

    $$("nav a[data-page]").forEach(a => {
        a.addEventListener("click", (e) => {
            e.preventDefault();
            navigate(a.dataset.page);
        });
    });

    // Keyboard navigation for nav dropdown groups
    $$("nav .nav-group-label[tabindex]").forEach(label => {
        label.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                const dropdown = label.parentElement.querySelector(".nav-dropdown");
                if (dropdown) {
                    const firstLink = dropdown.querySelector("a");
                    if (firstLink) firstLink.focus();
                }
            }
        });
    });

    // Arrow key navigation inside dropdowns
    $$("nav .nav-dropdown").forEach(dropdown => {
        dropdown.addEventListener("keydown", (e) => {
            const links = Array.from(dropdown.querySelectorAll("a"));
            const idx = links.indexOf(document.activeElement);
            if (e.key === "ArrowDown") {
                e.preventDefault();
                const next = idx < links.length - 1 ? idx + 1 : 0;
                links[next].focus();
            } else if (e.key === "ArrowUp") {
                e.preventDefault();
                const prev = idx > 0 ? idx - 1 : links.length - 1;
                links[prev].focus();
            } else if (e.key === "Escape") {
                const label = dropdown.parentElement.querySelector(".nav-group-label");
                if (label) label.focus();
            }
        });
    });

    window.addEventListener("hashchange", () => {
        if (window._skipHash) { window._skipHash = false; return; }
        let page = location.hash.length > 1 ? location.hash.substring(1) : "dashboard";
        if (pageAliases[page]) {
            page = pageAliases[page];
            history.replaceState(null, "", page === "dashboard" ? location.pathname : `${location.pathname}#${page}`);
        }
        // A Settings section opens even when Settings is already on screen.
        if (_settingsSectionOf(page) !== null) { navigate(page); return; }
        if (pages[page] && page !== currentPage) navigate(page);
    });

    // ── Identity check: fetch /api/me, ask who this is if needed ──
    window._currentUser = null;
    window._currentUserReady = fetch("/api/me", { headers: apiHeaders() }).then(r => r.json()).then(me => {
        window._currentUser = me;
        if (me.person_id || (me.is_host && _hostChoseNoUser())) _showConnectedUser(me);
        else _showRegistrationModal(me);
        _applyAccessUi(me);
    }).catch(() => {});

    initAIChatPanel();
    navigate(getInitialPage()).then(_consumeAIInvestigationDeepLink);

    // Show version in nav, with a live check against GitHub main so "am I on
    // the latest version?" is answered inside the app.
    api("/api/version").then(v => {
        const el = document.getElementById("app-version");
        if (!el || !v.version) return;
        el.textContent = "#" + v.version;
        if (v.up_to_date === true) {
            el.textContent += " · up to date";
            el.style.color = "#3fb950";
            el.style.opacity = "1";
            el.title = "This install matches the latest commit on GitHub main.";
        } else if (v.up_to_date === false) {
            el.textContent += " · update available";
            el.style.color = "#d29922";
            el.style.opacity = "1";
            el.title = "A newer version is on GitHub ("
                + String(v.latest_commit || "").slice(0, 9)
                + "). Open System > Updates or run setup.ps1.";
        } else {
            el.title = "Update check unavailable"
                + (v.update_check_error ? ": " + v.update_check_error : "");
        }
    }).catch(() => {});

    // Theme toggle
    const themeToggle = document.getElementById("theme-toggle");
    if (themeToggle) {
        // Restore saved preference
        const saved = localStorage.getItem("dg-theme");
        if (saved === "dark") document.documentElement.classList.add("dark");
        else if (saved === "light") document.documentElement.classList.add("light");
        updateThemeIcon();

        themeToggle.addEventListener("click", () => {
            const html = document.documentElement;
            if (html.classList.contains("dark")) {
                html.classList.remove("dark");
                html.classList.add("light");
                localStorage.setItem("dg-theme", "light");
            } else if (html.classList.contains("light")) {
                html.classList.remove("light");
                html.classList.add("dark");
                localStorage.setItem("dg-theme", "dark");
            } else {
                // Auto mode - toggle to opposite of system preference
                const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
                if (prefersDark) {
                    html.classList.add("light");
                    localStorage.setItem("dg-theme", "light");
                } else {
                    html.classList.add("dark");
                    localStorage.setItem("dg-theme", "dark");
                }
            }
            updateThemeIcon();
        });
    }
});
