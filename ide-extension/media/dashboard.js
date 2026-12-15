/* global acquireVsCodeApi */
// Draws the COVAL dashboard. All text from scans is added with textContent, never as HTML.
(function () {
  "use strict";
  const vscode = acquireVsCodeApi();
  const app = document.getElementById("app");
  const open = new Set((vscode.getState() || {}).open || []);
  let state = null;

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const send = (type, extra) => vscode.postMessage(Object.assign({ type }, extra));
  const button = (label, className, onClick) => {
    const node = el("button", className, label);
    node.type = "button";
    node.addEventListener("click", onClick);
    return node;
  };
  const tone = (score) => (score == null ? "none" : score >= 70 ? "good" : score >= 55 ? "fair" : "poor");
  const format = (score) => (score == null ? "–" : String(Math.round(score * 10) / 10));

  function ring() {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 120 120");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", state.overall == null ? "No score yet" : `Overall score ${format(state.overall)} out of 100`);
    const circle = (className) => {
      const node = document.createElementNS(NS, "circle");
      node.setAttribute("cx", "60");
      node.setAttribute("cy", "60");
      node.setAttribute("r", "50");
      node.setAttribute("class", className);
      svg.appendChild(node);
      return node;
    };
    circle("ring-track");
    const value = circle(`ring-value tone-${tone(state.overall)}`);
    value.setAttribute("stroke-dasharray", `${((state.overall || 0) / 100) * 314.16} 314.16`);
    const text = (className, y, content) => {
      const node = document.createElementNS(NS, "text");
      node.setAttribute("x", "60");
      node.setAttribute("y", y);
      node.setAttribute("class", className);
      node.textContent = content;
      svg.appendChild(node);
    };
    text("ring-score", "62", format(state.overall));
    text("ring-grade", "82", state.grade ? `Grade ${state.grade}` : "of 100");
    return svg;
  }

  function header() {
    const box = el("header", "summary");
    box.appendChild(ring());
    const copy = el("div", "summary-copy");
    copy.appendChild(el("strong", "", state.scanned ? state.workspace : "Not scored yet"));
    copy.appendChild(el("span", "muted", state.scanning ? "Scoring your code…"
      : state.scanned ? `${state.findings} finding${state.findings === 1 ? "" : "s"} from 6 local agents`
        : "Your code stays on this computer."));
    const actions = el("div", "actions");
    const scan = button(state.scanning ? "Scoring…" : state.scanned ? "Re-scan" : "Score workspace", "primary", () => send("scan"));
    scan.disabled = state.scanning;
    actions.appendChild(scan);
    actions.appendChild(button("Open in COVAL", "", () => send("openWeb")));
    copy.appendChild(actions);
    const toggle = el("label", "toggle");
    const box2 = el("input");
    box2.type = "checkbox";
    box2.checked = state.scanOnSave;
    box2.addEventListener("change", () => send("scanOnSave", { value: box2.checked }));
    toggle.appendChild(box2);
    toggle.appendChild(el("span", "", "Scan on save"));
    copy.appendChild(toggle);
    box.appendChild(copy);
    return box;
  }

  function card(agent) {
    const node = button("", `card tone-${tone(agent.score)} source-${agent.source}`, () => {
      if (agent.source === "locked") return send("connectReport");
      if (open.has(agent.id)) open.delete(agent.id); else open.add(agent.id);
      vscode.setState({ open: [...open] });
      render();
      const group = document.getElementById(`group-${agent.id}`);
      if (group && open.has(agent.id)) group.scrollIntoView({ block: "nearest" });
    });
    node.appendChild(el("span", "card-label", agent.label));
    if (agent.source === "locked") {
      node.appendChild(el("span", "card-locked", "Sign in to see"));
    } else {
      node.appendChild(el("span", "card-score", agent.error ? "!" : format(agent.score)));
      const meta = agent.error ? "No score" : agent.score == null ? (state.scanned || agent.source === "web" ? "No score" : "Not run") : `Grade ${agent.grade}`;
      node.appendChild(el("span", "card-meta", agent.source === "web" ? `${meta} · web` : meta));
      const bar = el("span", "bar");
      const fill = el("i");
      fill.style.width = `${Math.max(0, Math.min(100, agent.score || 0))}%`;
      bar.appendChild(fill);
      node.appendChild(bar);
      node.setAttribute("aria-expanded", String(open.has(agent.id)));
    }
    return node;
  }

  function group(agent) {
    const box = el("section", "group");
    box.id = `group-${agent.id}`;
    const head = button("", "group-head", () => {
      if (open.has(agent.id)) open.delete(agent.id); else open.add(agent.id);
      vscode.setState({ open: [...open] });
      render();
    });
    head.setAttribute("aria-expanded", String(open.has(agent.id)));
    head.appendChild(el("span", "chevron", open.has(agent.id) ? "▾" : "▸"));
    head.appendChild(el("strong", "", agent.label));
    head.appendChild(el("span", "count", agent.error ? "!" : String(agent.findings.length)));
    box.appendChild(head);
    if (!open.has(agent.id)) return box;
    const body = el("div", "group-body");
    if (agent.error) body.appendChild(el("p", "muted", agent.error));
    else if (agent.summary) body.appendChild(el("p", "muted", agent.summary));
    for (const finding of agent.findings) {
      const item = finding.id !== undefined ? button("", "finding", () => send("open", { id: finding.id })) : el("div", "finding is-static");
      item.appendChild(el("strong", "", finding.title));
      if (finding.location) item.appendChild(el("code", "", finding.location));
      if (finding.detail) item.appendChild(el("span", "muted", finding.detail));
      body.appendChild(item);
    }
    if (!agent.error && !agent.findings.length) body.appendChild(el("p", "muted", "Nothing to fix here."));
    box.appendChild(body);
    return box;
  }

  function render() {
    if (!state) return;
    const scroll = window.scrollY;
    app.textContent = "";
    app.appendChild(header());

    const cards = el("div", "cards");
    for (const agent of state.agents) cards.appendChild(card(agent));
    app.appendChild(cards);

    const web = el("div", "web-note");
    if (state.web) {
      web.appendChild(el("span", "muted", `Documentation, Modularity, Security and Error handling come from your web report of ${state.web.name}.`));
      web.appendChild(button("Change report", "link", () => send("connectReport")));
    } else {
      web.appendChild(el("span", "muted", "Four agents run on the web. Sign in, share a repository's report, then paste its link here."));
      web.appendChild(button("Connect web report", "link", () => send("connectReport")));
    }
    if (state.webError) web.appendChild(el("span", "error", state.webError));
    app.appendChild(web);

    const groups = state.agents.filter((agent) => agent.source !== "locked" && (state.scanned || agent.source === "web"));
    if (groups.length) {
      app.appendChild(el("h2", "", "Findings"));
      for (const agent of [...groups].sort((a, b) => (a.score ?? 101) - (b.score ?? 101))) app.appendChild(group(agent));
    }
    window.scrollTo(0, scroll);
  }

  window.addEventListener("message", (event) => {
    if (event.data && event.data.type === "state") {
      state = event.data.state;
      render();
    }
  });
  send("ready");
})();
