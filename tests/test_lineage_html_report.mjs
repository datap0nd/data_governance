// Pipelines for an HTML report: what it reads, where that was found, and the diagram's last column.
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../app/static/app.js", import.meta.url), "utf8");
const start = source.indexOf("// An HTML report's lineage: how it is refreshed and published");
const end = source.indexOf("function _renderLineageDiagram(data) {", start);
assert.ok(start > 0 && end > start, "The HTML report lineage helpers precede the diagram renderer");

const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[char]));
const context = { esc, timeAgo: value => (value ? "2h ago" : "never") };
vm.createContext(context);
vm.runInContext(
    `${source.slice(start, end)}
     this.note = _lineageHtmlSourcesNote; this.chain = _lineageHtmlReportHtml; this.card = _lineageHtmlReportCard;
     this.columns = _lineageHtmlColumnDefs; this.evidence = _lineageHtmlSourceEvidence;`,
    context,
);
const same = (actual, expected) => assert.equal(JSON.stringify(actual), JSON.stringify(expected));

const report = { name: "Trade-in <value>", kind: "html", repository_url: "https://github.example.com/team/trade-in", site_url: "" };
const flow = { name: "Trade-in value", report_key: "trade_in_html", last_status: "succeeded", last_finished_at: "2026-12-14T06:00:00" };

// Before any refresh: say what to do, not that sources are unsupported.
const never = context.note({ html_sources: { read: false, counts: {} } });
assert.match(never, /Run the report once from Flows &gt; HTML Reports|Run the report once from Flows > HTML Reports/);
assert.doesNotMatch(never, /does not read/);
assert.match(context.note({ html_sources: { read: false, counts: { linked: 1 } } }), /materialized view this report waits for is linked below/);

// After a refresh: how many, from which commit and run.
const read = context.note({ html_sources: {
    read: true, complete: true, commit: "0123456789abcdef", run_id: 42, read_at: "2026-12-14T06:00:00",
    counts: { linked: 3, unverified: 1, ambiguous: 1, not_found: 9 }, waiting: ["sales.<orders>", "shared.calendar"], dropped: 0,
} });
assert.match(read, /3 relations read from the repository at commit 0123456, 2h ago/);
assert.match(read, /href="\/flow-runs\/42"/);
assert.match(read, /2 names are not confirmed yet \(<code>sales\.&lt;orders&gt;<\/code>, <code>shared\.calendar<\/code>\)\. Recheck lineage asks PostgreSQL again\./);
assert.doesNotMatch(read, /not_found|9 /, "Names that are not relations are noise, not a message");

const nothing = context.note({ html_sources: { read: true, complete: false, counts: {}, dropped: 12 } });
assert.match(nothing, /0 relations read/);
assert.match(nothing, /did not finish reading the repository/);
assert.match(nothing, /METRONOME_SOURCE/, "A script with run-time SQL is told how to declare its sources");
assert.match(nothing, /12 more name\(s\) were beyond the limit/);

// The refresh chain stays, and carries the note.
const chain = context.chain({ report, refresh_flow: flow, html_sources: { read: false, counts: {} } });
for (const step of ["Repository", "Flow", "HTML report", "Published site"]) assert.match(chain, new RegExp(`>${step}<`));
assert.match(chain, /Trade-in &lt;value&gt;/, "Report names are escaped");
assert.match(chain, /What this report reads\./);

// The diagram ends at the report instead of Power BI tables and visuals.
const defs = [{ key: "upstreams" }, { key: "flows" }, { key: "mv_upstream_1" }, { key: "sources" }, { key: "tables" }, { key: "visuals" }];
same(context.columns(defs).map(col => col.key), ["upstreams", "flows", "mv_upstream_1", "sources", "html_report"]);
assert.equal(context.columns(defs).at(-1).label, "HTML report");

const card = context.card({ report, refresh_flow: flow });
assert.match(card, /data-lin-id="html-report"/);
assert.match(card, /lin-st-ok/);
assert.match(card, /Last refresh succeeded 2h ago/);
assert.match(context.card({ report, refresh_flow: { ...flow, last_status: "failed" } }), /lin-st-err[\s\S]*Last refresh failed/);
assert.match(context.card({ report, refresh_flow: null }), /lin-st-warn[\s\S]*Not refreshed yet/);

// Each connection says where the relation was found.
assert.equal(context.evidence({ html_source: { found_by: "scan", evidence: "refresh_and_deploy.py:14" } }), "queried in refresh_and_deploy.py:14");
assert.equal(context.evidence({ html_source: { found_by: "scan", evidence: "" } }), "queried in the repository");
assert.equal(context.evidence({ html_source: { found_by: "script", evidence: "" } }), "declared by the refresh script");
assert.equal(context.evidence({ html_source: { found_by: "schedule" } }), "the report is set to refresh after this materialized view");
assert.equal(context.evidence({}), "linked to this report by hand under Sources");

// The renderer uses them: an HTML report with tables gets the diagram, with source -> report edges.
assert.match(source, /if \(htmlReport && tableNodes\.length === 0\) \{\s*container\.innerHTML = _lineageHtmlReportHtml\(data\);/);
assert.match(source, /add\(`source-\$\{t\.source_id\}`, "html-report", true/);
assert.match(source, /_lineageHtmlColumnDefs\(_lineageColumnDefs\(colState, upstreamColumnDefs\)\)/);

console.log("HTML report lineage display tests passed");
