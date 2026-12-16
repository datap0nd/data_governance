import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../app/static/app.js", import.meta.url), "utf8");
const start = source.indexOf("function _flowListHtml");
const end = source.indexOf("/** The folder a report sits in", start);

assert.notEqual(start, -1, "Flow list renderer must exist");
assert.notEqual(end, -1, "Flow list renderer must precede report helpers");

const context = {
    window: { _flowsState: { catalog: { asap_download_types: [] } } },
    esc: value => String(value ?? ""),
    formatDate: value => String(value),
    timeAgo: value => String(value),
    _flowEmptyState: () => "empty",
    _flowStatusBadge: status => `<status>${status ?? ""}</status>`,
};
vm.createContext(context);
vm.runInContext(`${source.slice(start, end)}\nthis.renderFlowList = _flowListHtml;`, context);

const html = context.renderFlowList([{
    id: 1,
    name: "Daily export",
    enabled: true,
    schedule_type: "daily",
    source_type: "file",
    local_file_path: "C:\\input.csv",
    file_format: "csv",
    output_mode: "direct_replace",
    last_status: "completed",
    freshness_health: { status: "pending" },
}], [{ status: "online" }], {}, []);

assert.doesNotMatch(html, /<th>Freshness<\/th>/, "Flows must not display freshness");
assert.doesNotMatch(html, />Pending</, "Flows must not render pending freshness health");
assert.match(source, /label: "Freshness"/, "Sources must retain their Freshness column");
assert.doesNotMatch(source, /function _flowFreshnessHtml/, "Unused Flow freshness renderer must be removed");

console.log("flows display tests passed");

const render = flow => context.renderFlowList([{ id: 2, name: "Export", ...flow }], [], {}, []);
assert.deepEqual(Array.from(context._flowSortColumns(), column => column[1]), ["Flow", "Active", "Owner", "Source", "Type", "Browser", "Schedule", "Last run"]);
assert.doesNotMatch(html, /flow-activity-scroll|Live activity/);
assert.match(render({ schedule_type: "manual" }), /aria-label="Active: Export"[^>]*disabled/);
assert.match(render({ schedule_type: "manual" }), /title="Choose a schedule to activate this flow"/);
assert.doesNotMatch(render({ owner_name: "Dana" }), /Owner: Dana|No owner/);
assert.match(render({ source_type: "portal" }), /data-field="browser_mode"/);
for (const source_type of ["outlook", "file"]) {
    assert.doesNotMatch(render({ source_type }), /data-field="browser_mode"/);
}
for (const [config, label] of [
    [{ schedule_type: "manual" }, "Manual"],
    [{ schedule_type: "daily" }, "Daily"],
    [{ schedule_type: "weekly", schedule_days: ["monday"] }, "Mondays"],
    [{ schedule_type: "weekly", schedule_days: ["wednesday", "monday"] }, "Mondays and Wednesdays"],
    [{ schedule_type: "monthly", schedule_day: 15 }, "Monthly · day 15"],
]) assert.match(render({ ...config, next_run_at: "hidden-next" }), new RegExp(`<td>${label}<div id="flow-wait-2"[^>]*></div></td>`));
// The Scheduled filter offers "Next 3 days"; the list itself shows no next-run label.
const unscheduled = render({ next_run_at: "hidden-next" });
assert.doesNotMatch(unscheduled, /hidden-next/);
assert.doesNotMatch(unscheduled.slice(unscheduled.indexOf('<section id="flow-execution-pane"')), /Next /);

assert.match(render({ last_status: "queued" }), /Waiting/);
context.window._flowsState.people = [{ id: 7, name: "Dana" }];
assert.match(render({ owner_person_id: 7 }), /<option value="7" selected>Dana/);
assert.match(render({}), /<option value="">Unassigned/);
const css = fs.readFileSync(new URL("../app/static/style.css", import.meta.url), "utf8");
assert.match(css, /main:has\(\.flow-page-header\) \{ max-width: none;/);
assert.match(css, /\.flow-run-status \.badge \{ white-space: nowrap; overflow-wrap: normal;/);
assert.match(html, /data-flow-classification="production"[^>]*aria-selected="true"/);
assert.match(html, /Production <span>1<\/span>/);
assert.match(html, /Draft flows <span>0<\/span>/);
assert.match(html, /flow-classification[^>]*data-classification="draft"[^>]*>Move to Draft/);
context.window._flowsState.classification = "draft";
const drafts = context.renderFlowList([
    {id: 3, name: "Live", classification: "production", source_type: "file"},
    {id: 4, name: "Work in progress", classification: "draft", source_type: "file"},
], [], {}, []);
assert.match(drafts, /data-flow-id="4"/);
assert.doesNotMatch(drafts, /data-flow-id="3"/);
assert.match(drafts, /data-classification="production"[^>]*>Move to Production/);
context.window._flowsState.classification = "production";

const running = { id: 10, flow_id: 2, status: "running", progress: { completed: 3, total: 50, message: "Inserting into SQL", runners: [{id:"one",message:"Download",completed:3,total:50},{id:"two",message:"Download",completed:1,total:3},{id:"three",message:"Prepare",completed:0,total:3}], phases: [{label:"Download",completed:3,total:50}] } };
const live = context.renderFlowList([{ id: 2, name: "Export" }], [], {}, [running]);
assert.equal((live.match(/class="flow-worker-emoji"/g) || []).length, 3);
assert.match(live, /3 workers/);
assert.match(live, /3 \/ 50 steps/);
assert.match(live, /aria-valuenow="3"/);
assert.match(live, /Inserting into SQL/);
assert.match(live, /class="flow-name-cell"[\s\S]*class="flow-row-progress"/);
assert.match(css, /@keyframes flow-worker-working/);
assert.match(css, /prefers-reduced-motion: reduce/);
assert.equal(context._flowRowProgressHtml({...running, status: "succeeded"}), "");

const five = context._flowRowProgressHtml({...running, progress: {...running.progress,
    runners: Array.from({length:5}, (_, i) => ({id:`worker-${i+1}`, task_id:i+1,
        label:`Export ${i+1} of 5`, message:`Downloading file ${i+1}`, completed:i % 3, total:3,
        phases:[{label:"Download",completed:i%3,total:3}]}))}});
assert.equal((five.match(/role="progressbar"/g) || []).length, 5);
assert.equal((five.match(/class="flow-worker-emoji"/g) || []).length, 5);
assert.match(five, /5 workers/);
for (let i=1;i<=5;i++) assert.match(five, new RegExp(`data-worker-id="worker-${i}"`));
assert.equal((context._flowRowProgressHtml({...running, status:"queued",progress:{}}).match(/role="progressbar"/g) || []).length,0);

// Email the final file: the Download cell names the recipients and run rows reuse one status text.
context.window._flowsState.classification = "production";
assert.match(render({ email_delivery: { enabled: true, recipients: ["ops@example.test"] } }), /· Email 1 recipient\(s\)/);
assert.doesNotMatch(render({ email_delivery: { enabled: false, recipients: [] } }), /· Email/);
assert.equal(context._flowEmailStatusText({ status: "pending" }), "Email: handed to Outlook, waiting for its receipt");
assert.equal(context._flowEmailStatusText({ status: "submitted" }), "Email submitted by Outlook");
assert.equal(context._flowEmailStatusText({ status: "submitted", detail: "Attachments skipped: 30.0 MB exceeds the 20 MB limit" }), "Email submitted by Outlook: Attachments skipped: 30.0 MB exceeds the 20 MB limit");
assert.equal(context._flowEmailStatusText({ status: "failed", detail: "Access is denied." }), "Email not sent: Access is denied.");
assert.equal(context._flowEmailStatusText({ status: "unknown" }), "Email: no Outlook receipt within 24 hours");
assert.equal(context._flowEmailStatusText({ status: "skipped", detail: "Nothing new was found" }), "Email skipped: Nothing new was found");
assert.equal(context._flowEmailStatusText({ status: null }), "Email: not attempted yet");
assert.equal(context._flowEmailStatusText(null), "");
console.log("flows display email tests passed");
