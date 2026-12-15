"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const { buildState, loadReport, reportSource } = require("../lib/dashboard");

const web = "https://coval.example/dashboard#code-evaluation";
const scan = {
  workspace: path.resolve("demo"),
  overall: 72,
  results: [{ id: "performance", label: "Performance", score: 70, grade: "B", summary: "", findings: [
    { title: "Loop I/O", location: "src/a.py:6" },
    { title: "Escapes the folder", location: "../../secret.txt:1" },
  ] }],
};

test("accepts share links and tokens only", () => {
  assert.equal(reportSource("", web), null);
  assert.equal(reportSource("https://coval.example/report/sample", web).api, "https://coval.example/sample-report.json");
  assert.equal(reportSource("abcdefghijklmnopqrstuvwx", web).api, "https://coval.example/api/share?token=abcdefghijklmnopqrstuvwx");
  assert.equal(reportSource("http://evil.example/report/abcdefghijklmnopqrstuvwx", web), null);
  assert.equal(reportSource("https://coval.example/other", web), null);
});

test("shows ten agents, with the web four locked until a report is connected", () => {
  const { state, targets } = buildState({ scans: [scan] });
  assert.equal(state.agents.length, 10);
  assert.deepEqual(state.agents.filter((agent) => agent.source === "locked").map((agent) => agent.id), ["documentation", "modularity", "security", "error_handling"]);
  assert.equal(state.findings, 2);
  const [inside, outside] = state.agents.find((agent) => agent.id === "performance").findings;
  assert.deepEqual(targets.get(inside.id), { file: path.resolve("demo", "src", "a.py"), line: 5 });
  assert.equal(outside.id, undefined, "files outside the folder are never opened");
});

test("fills the web four from a shared report", async () => {
  const report = await loadReport({ api: "x" }, async () => ({ ok: true, json: async () => ({ report: { name: "demo", evaluations: [{ id: "security", score: 58, fixes: [{ title: "Rotate the key" }] }] } }) }));
  const { state } = buildState({ web: report });
  const security = state.agents.find((agent) => agent.id === "security");
  assert.equal(security.source, "web");
  assert.equal(security.grade, "C");
  assert.equal(security.findings[0].title, "Rotate the key");
  await assert.rejects(loadReport({ api: "x" }, async () => ({ ok: false, status: 404, json: async () => ({ error: "gone" }) })), /gone/);
});
