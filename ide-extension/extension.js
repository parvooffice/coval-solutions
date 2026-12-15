"use strict";

const crypto = require("node:crypto");
const path = require("node:path");
const vscode = require("vscode");
const { agentsRoot, findEngine, scanWorkspace } = require("./lib/agents");
const { buildState, loadReport, reportSource } = require("./lib/dashboard");

const SCAN_ON_SAVE_INTERVAL_MS = 60_000;
const settings = () => vscode.workspace.getConfiguration("coval");

// The COVAL sidebar: a score ring, ten agent cards, and findings that jump to the line.
class Dashboard {
  constructor(extensionUri) {
    this.extensionUri = extensionUri;
    this.view = null;
    this.data = { scans: [], web: null, webError: "", scanning: false };
    this.targets = new Map();
  }

  resolveWebviewView(view) {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "media")] };
    view.webview.html = this.html(view.webview);
    view.webview.onDidReceiveMessage((message) => this.onMessage(message));
    view.onDidDispose(() => { this.view = null; });
  }

  html(webview) {
    const asset = (name) => webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "media", name));
    const nonce = crypto.randomBytes(16).toString("base64");
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="stylesheet" href="${asset("dashboard.css")}">
</head>
<body>
  <main id="app"></main>
  <script nonce="${nonce}" src="${asset("dashboard.js")}"></script>
</body>
</html>`;
  }

  update(changes) {
    Object.assign(this.data, changes);
    this.post();
  }

  post() {
    const { state, targets } = buildState({ ...this.data, scanOnSave: Boolean(settings().get("scanOnSave")) });
    this.targets = targets;
    this.view?.webview.postMessage({ type: "state", state });
  }

  async onMessage(message) {
    if (message?.type === "ready") this.post();
    else if (message?.type === "scan") await vscode.commands.executeCommand("coval.scanWorkspace");
    else if (message?.type === "openWeb") await vscode.commands.executeCommand("coval.openWebApp");
    else if (message?.type === "connectReport") await vscode.commands.executeCommand("coval.connectReport");
    else if (message?.type === "scanOnSave") {
      await settings().update("scanOnSave", Boolean(message.value), vscode.ConfigurationTarget.Global);
      this.post();
    } else if (message?.type === "open") {
      // The panel only sends an id; the file path comes from our own scan.
      const target = this.targets.get(String(message.id));
      if (!target) return;
      try {
        await vscode.window.showTextDocument(vscode.Uri.file(target.file), { selection: new vscode.Range(target.line, 0, target.line, 0) });
      } catch {
        vscode.window.showInformationMessage(`COVAL: ${path.basename(target.file)} isn't a file in this folder yet.`);
      }
    }
  }
}

function activate(context) {
  const root = agentsRoot(context.extensionPath);
  // The Windows build ships coval-engine.exe, so no Python install is needed.
  const engine = findEngine(context.extensionPath);
  const diagnostics = vscode.languages.createDiagnosticCollection("coval");
  const dashboard = new Dashboard(context.extensionUri);
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  const output = vscode.window.createOutputChannel("COVAL");
  status.command = "coval.scanWorkspace";
  status.text = "$(beaker) COVAL";
  status.tooltip = "Score this workspace with COVAL";
  status.show();
  let running = false;
  let lastScan = 0;

  function publish(scans) {
    diagnostics.clear();
    const byFile = new Map();
    for (const scan of scans) {
      for (const agent of scan.results) {
        for (const finding of agent.findings) {
          if (!finding.position?.file) continue;
          const file = path.join(scan.workspace, finding.position.file);
          const line = Math.max(0, (finding.position.line || 1) - 1);
          const diagnostic = new vscode.Diagnostic(new vscode.Range(line, 0, line, Number.MAX_SAFE_INTEGER),
            `${finding.title}${finding.detail ? ` — ${finding.detail}` : ""}`,
            finding.position.line ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Information);
          diagnostic.source = `COVAL ${agent.label}`;
          if (!byFile.has(file)) byFile.set(file, []);
          byFile.get(file).push(diagnostic);
        }
      }
    }
    for (const [file, list] of byFile) diagnostics.set(vscode.Uri.file(file), list);
    const overall = scans.length ? scans[0].overall : null;
    status.text = overall == null ? "$(beaker) COVAL" : `$(beaker) COVAL ${overall}`;
    status.tooltip = scans.map((scan) => `${path.basename(scan.workspace)}: ${scan.overall ?? "no score"} overall`).join("\n") + "\nClick to score again";
  }

  async function scan() {
    const folders = (vscode.workspace.workspaceFolders || []).filter((folder) => folder.uri.scheme === "file");
    if (!folders.length) {
      vscode.window.showInformationMessage("Open a folder to score it with COVAL.");
      return;
    }
    if (running) return;
    running = true;
    lastScan = Date.now();
    dashboard.update({ scanning: true });
    const config = settings();
    try {
      const scans = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Window, title: "COVAL: scoring workspace" },
        () => Promise.all(folders.map((folder) => scanWorkspace({
          engine: config.get("useBundledEngine") === false ? null : engine,
          python: config.get("pythonPath") || "python",
          root,
          workspace: folder.uri.fsPath,
          enabled: config.get("agents") || [],
        }))),
      );
      publish(scans);
      dashboard.update({ scans, scanning: false });
      const failures = scans.flatMap((item) => item.results.filter((agent) => agent.error));
      for (const failure of failures) output.appendLine(`[${new Date().toLocaleTimeString()}] ${failure.label}: ${failure.error}`);
      // A folder with nothing for an agent to read is normal; only warn when something broke.
      const broken = failures.filter((failure) => !/no (analyzable )?source files/i.test(failure.error));
      if (broken.length) {
        vscode.window.showWarningMessage(`COVAL: ${broken.length} agent(s) could not run. ${broken[0].error}`, "Show details", "Settings").then((choice) => {
          if (choice === "Show details") output.show();
          if (choice === "Settings") vscode.commands.executeCommand("workbench.action.openSettings", "coval.pythonPath");
        });
      } else {
        const findings = scans.reduce((sum, item) => sum + item.results.reduce((count, agent) => count + agent.findings.length, 0), 0);
        vscode.window.setStatusBarMessage(`COVAL: overall ${scans[0].overall} · ${findings} findings`, 6000);
      }
    } finally {
      running = false;
      if (dashboard.data.scanning) dashboard.update({ scanning: false });
    }
  }

  async function refreshReport() {
    const source = reportSource(settings().get("reportLink"), settings().get("webAppUrl"));
    if (!source) return dashboard.update({ web: null, webError: "" });
    try {
      dashboard.update({ web: await loadReport(source), webError: "" });
    } catch (error) {
      dashboard.update({ web: null, webError: `Couldn't load your web report. ${error.message}` });
    }
  }

  async function connectReport() {
    const current = settings().get("reportLink") || "";
    if (!current) {
      const choice = await vscode.window.showInformationMessage(
        "Documentation, Modularity, Security and Error handling run on the COVAL web app. Sign in there, share a repository's report, then paste the link here.",
        "Paste report link", "Sign in on the web");
      if (choice === "Sign in on the web") return vscode.commands.executeCommand("coval.openWebApp");
      if (choice !== "Paste report link") return;
    }
    const value = await vscode.window.showInputBox({
      title: "Connect your COVAL web report",
      prompt: "In COVAL, open Code evaluation and click Share on a repository. Leave empty to disconnect.",
      placeHolder: "https://…/report/…",
      value: current,
      ignoreFocusOut: true,
      validateInput: (text) => (!text.trim() || reportSource(text, settings().get("webAppUrl")) ? null : "Paste a COVAL share link (…/report/…)."),
    });
    if (value === undefined) return;
    await settings().update("reportLink", value.trim(), vscode.ConfigurationTarget.Global);
    await refreshReport();
  }

  context.subscriptions.push(
    diagnostics, status, output,
    vscode.window.registerWebviewViewProvider("coval.scores", dashboard, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.commands.registerCommand("coval.scanWorkspace", scan),
    vscode.commands.registerCommand("coval.clearFindings", () => { diagnostics.clear(); dashboard.update({ scans: [] }); status.text = "$(beaker) COVAL"; }),
    vscode.commands.registerCommand("coval.openWebApp", () => vscode.env.openExternal(vscode.Uri.parse(settings().get("webAppUrl")))),
    vscode.commands.registerCommand("coval.connectReport", connectReport),
    vscode.workspace.onDidSaveTextDocument(() => {
      if (settings().get("scanOnSave") && Date.now() - lastScan > SCAN_ON_SAVE_INTERVAL_MS) scan();
    }),
  );
  refreshReport();
}

function deactivate() {}

module.exports = { activate, deactivate };
