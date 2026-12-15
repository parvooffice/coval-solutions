// Turns local scan results (and an optional shared web report) into what the dashboard shows.
// No `vscode` import, so it can be tested with plain Node.
"use strict";

const path = require("node:path");
const { AGENTS, grade, parseLocation } = require("./agents");

// These four run on the COVAL web app only.
const WEB_AGENTS = [
  { id: "documentation", label: "Documentation" },
  { id: "modularity", label: "Modularity" },
  { id: "security", label: "Security" },
  { id: "error_handling", label: "Error handling" },
];
const LOCAL_IDS = new Set(AGENTS.map((agent) => agent.id));
const TOKEN = /^(sample|[A-Za-z0-9_-]{20,64})$/;

// Accepts a share link (https://…/report/<token>) or just the token.
function reportSource(link, webAppUrl) {
  const text = String(link || "").trim();
  if (!text) return null;
  let origin;
  let token = text;
  try {
    if (/^https?:\/\//i.test(text)) {
      const url = new URL(text);
      if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) return null;
      origin = url.origin;
      token = (url.pathname.match(/^\/report\/([^/]+)\/?$/) || [])[1] || "";
    } else {
      origin = new URL(webAppUrl).origin;
    }
  } catch {
    return null;
  }
  if (!TOKEN.test(token)) return null;
  return {
    link: `${origin}/report/${token}`,
    api: token === "sample" ? `${origin}/sample-report.json` : `${origin}/api/share?token=${encodeURIComponent(token)}`,
  };
}

async function loadReport(source, fetcher = fetch) {
  const response = await fetcher(source.api, { signal: AbortSignal.timeout(15_000) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `The report could not be loaded (${response.status}).`);
  const report = body.report || body;
  if (!Array.isArray(report.evaluations)) throw new Error("That link isn't a COVAL report.");
  return report;
}

// Returns the state to draw, plus where each clickable finding points.
function buildState({ scans = [], web = null, webError = "", scanning = false, scanOnSave = false } = {}) {
  const targets = new Map();
  let nextId = 0;

  function localFindings(agentId) {
    return scans.flatMap((scan) => (scan.results.find((item) => item.id === agentId)?.findings || []).map((finding) => {
      const position = finding.position || parseLocation(finding.location);
      const item = { title: finding.title, detail: finding.detail || "", location: finding.location || "" };
      if (position?.file) {
        const file = path.resolve(scan.workspace, position.file);
        // Only ever open files inside the folder that was scanned.
        if (!path.relative(scan.workspace, file).startsWith("..")) {
          item.id = String(nextId++);
          targets.set(item.id, { file, line: Math.max(0, (position.line || 1) - 1) });
        }
      }
      return item;
    }));
  }

  const ordered = [...WEB_AGENTS, ...AGENTS];
  const agents = ordered.map(({ id, label }) => {
    if (LOCAL_IDS.has(id)) {
      const result = scans[0]?.results.find((item) => item.id === id);
      return {
        id, label, source: "local",
        score: result?.score ?? null, grade: result?.grade || "", summary: result?.summary || "",
        error: result?.error || "", findings: localFindings(id),
      };
    }
    const result = web?.evaluations.find((item) => item.id === id);
    if (!web) return { id, label, source: "locked", score: null, grade: "", summary: "", error: "", findings: [] };
    const score = result?.score ?? null;
    return {
      id, label, source: "web", score, grade: result?.grade || grade(score), summary: result?.summary || "", error: "",
      findings: (result?.fixes || []).map((fix) => ({ title: String(fix.title || ""), detail: String(fix.detail || ""), location: String(fix.location || "") })),
    };
  });

  const overall = scans[0]?.overall ?? null;
  return {
    state: {
      scanning,
      scanOnSave,
      scanned: scans.length > 0,
      workspace: scans[0] ? path.basename(scans[0].workspace) : "",
      scannedAt: scans[0]?.scannedAt || "",
      overall,
      grade: grade(overall),
      findings: agents.filter((agent) => agent.source === "local").reduce((sum, agent) => sum + agent.findings.length, 0),
      web: web ? { name: web.name || "shared report", generatedAt: web.generatedAt || "" } : null,
      webError,
      agents,
    },
    targets,
  };
}

module.exports = { WEB_AGENTS, reportSource, loadReport, buildState };
