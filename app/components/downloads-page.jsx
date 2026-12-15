import { useState } from "react";
import Brand from "./brand";
import Icon from "./dashboard-icon";
import "../downloads.css";

// Update these when a new build is copied into public/downloads.
export const RELEASES = {
  windows: "https://github.com/parvooffice/coval-releases/releases/latest/download/COVAL-Setup.exe",
  vsixVersion: "0.3.0",
  vsix: "/downloads/coval-code-review-win32-x64-0.3.0.vsix",
  cliVersion: "0.2.0",
  cli: "/downloads/coval-cli-0.2.0.tgz",
};

const SECTIONS = [["windows", "Windows app"], ["vscode", "VS Code"], ["cli", "Command line"], ["agents", "The agents"], ["config", "Skip files"], ["help", "Help"]];

const AGENT_GUIDE = [
  ["Readability", "Function length, nesting and names.", true],
  ["Test coverage", "Whether tests exist and reach your modules.", true],
  ["Performance", "Costly patterns, such as network calls inside loops.", true],
  ["Maintainability", "Duplication, size and structure.", true],
  ["Scalability", "Timeouts, configuration and deployment setup.", true],
  ["Standards compliance", "Linter, formatter and type checking.", true],
  ["Documentation", "READMEs, comments and docstrings.", false],
  ["Modularity", "How well the code splits into parts.", false],
  ["Security", "Risky calls, secrets and unsafe input handling.", false],
  ["Error handling", "Swallowed errors and missing failure paths.", false],
];

function Code({ children, notify }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(children);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch { notify?.("Copy isn't available here. Select the text instead."); }
  }
  return <div className="dl-code"><pre><code>{children}</code></pre><button type="button" onClick={copy}>{copied ? "Copied" : "Copy"}</button></div>;
}

export default function DownloadsPage({ standalone = false, notify }) {
  const origin = window.location.origin;
  const cliUrl = `${origin}${RELEASES.cli}`;
  const jump = (id) => document.getElementById(`dl-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });

  const content = <div className="dl-page">
    <header className="dl-hero">
      <span className="eyebrow">DOWNLOADS AND DOCS</span>
      <h1>Review code where you work.</h1>
      <p>Scoring runs on your computer, so your code never leaves it. COVAL uses the internet only for your account, notifications and AI explanations.</p>
    </header>

    <div className="dl-cards">
      <article className="dl-card surface-card is-featured">
        <h2>COVAL for Windows</h2>
        <p>Your dashboard as an app, with Windows notifications, folder scoring from the tray, and the <code>coval</code> command. Updates itself.</p>
        <a className="button button-primary" href={RELEASES.windows}><Icon name="arrowDown" size={16} /> Download for Windows</a>
        <small>Windows 10 or 11, 64-bit</small>
      </article>
      <article className="dl-card surface-card">
        <h2>VS Code extension</h2>
        <p>A dashboard with your score ring and agent cards, warnings on the exact line, and scan on save. No Python needed on Windows.</p>
        <a className="button button-primary" href={RELEASES.vsix} download><Icon name="arrowDown" size={16} /> Download .vsix</a>
        <small>Version {RELEASES.vsixVersion}, Windows, 9 MB</small>
      </article>
      <article className="dl-card surface-card">
        <h2>Command line</h2>
        <p><code>coval scan</code> scores a folder. <code>coval review</code> compares your branch with main, in a terminal or in CI.</p>
        <button type="button" className="button button-primary" onClick={() => jump("cli")}><Icon name="code" size={16} /> See how to install</button>
        <small>Version {RELEASES.cliVersion}, any operating system</small>
      </article>
    </div>

    <nav className="dl-toc" aria-label="Documentation sections">{SECTIONS.map(([id, label]) => <button key={id} type="button" onClick={() => jump(id)}>{label}</button>)}</nav>

    <section className="dl-doc surface-card" id="dl-windows">
      <h2>Windows app</h2>
      <h3>Install</h3>
      <ol>
        <li>Download <strong>COVAL-Setup.exe</strong> and open it. It installs and starts, with no options to choose.</li>
        <li>If Windows shows “Windows protected your PC”, click <strong>More info</strong>, then <strong>Run anyway</strong>. We are still getting the app signed.</li>
        <li>Sign in with GitHub.</li>
      </ol>
      <h3>What you can do</h3>
      <ul>
        <li>Use everything on the website, in its own window.</li>
        <li>Get Windows notifications for team invites and Feed replies. Closing the window keeps COVAL in the system tray.</li>
        <li>Right-click the tray icon to score a folder, start COVAL with Windows, or check for updates.</li>
        <li>Open a new terminal and run <code>coval scan</code>.</li>
      </ul>
      <h3>Uninstall</h3>
      <p>Windows Settings, Apps, Installed apps, COVAL, Uninstall. This also removes the <code>coval</code> command.</p>
    </section>

    <section className="dl-doc surface-card" id="dl-vscode">
      <h2>VS Code extension</h2>
      <h3>Install</h3>
      <ol>
        <li>Download the <strong>.vsix</strong> file above.</li>
        <li>In VS Code, open <strong>Extensions</strong> (Ctrl+Shift+X), click <strong>⋯</strong>, then <strong>Install from VSIX…</strong> and choose the file.</li>
        <li>Open your project folder, click the <strong>COVAL</strong> icon in the sidebar, then <strong>Score workspace</strong>.</li>
      </ol>
      <h3>The dashboard</h3>
      <ul>
        <li>A ring with your overall score, and a card for each of the ten agents.</li>
        <li>Findings grouped by agent. Click one to jump to its line.</li>
        <li><strong>Re-scan</strong>, <strong>Scan on save</strong> and <strong>Open in COVAL</strong> are at the top.</li>
        <li>Six agents run on your computer. For Documentation, Modularity, Security and Error handling, sign in on the web, open Code evaluation, click <strong>Share</strong> on a repository, then choose <strong>Connect web report</strong> in the panel and paste the link.</li>
      </ul>
      <p>Or from a terminal:</p>
      <Code notify={notify}>{`code --install-extension coval-code-review-win32-x64-${RELEASES.vsixVersion}.vsix`}</Code>
      <h3>Commands</h3>
      <div className="dl-table"><table><tbody>
        <tr><th scope="row">COVAL: Score this workspace</th><td>Runs the agents and refreshes the findings.</td></tr>
        <tr><th scope="row">COVAL: Clear findings</th><td>Removes COVAL warnings and scores.</td></tr>
        <tr><th scope="row">COVAL: Open the full report in COVAL</th><td>Opens the web app.</td></tr>
        <tr><th scope="row">COVAL: Connect your web report</th><td>Fills in the four web agents from a share link.</td></tr>
      </tbody></table></div>
      <h3>Settings</h3>
      <div className="dl-table"><table><tbody>
        <tr><th scope="row"><code>coval.scanOnSave</code></th><td>Score again after you save, at most once a minute. Off by default.</td></tr>
        <tr><th scope="row"><code>coval.agents</code></th><td>Run only some of the local agents. Empty runs all six.</td></tr>
        <tr><th scope="row"><code>coval.pythonPath</code></th><td>Python 3.10+ to use when the bundled engine is off or not included.</td></tr>
        <tr><th scope="row"><code>coval.useBundledEngine</code></th><td>Use the engine inside the extension (Windows). On by default.</td></tr>
        <tr><th scope="row"><code>coval.reportLink</code></th><td>Your web report’s share link.</td></tr>
        <tr><th scope="row"><code>coval.webAppUrl</code></th><td>Where “Open the full report” goes.</td></tr>
      </tbody></table></div>
    </section>

    <section className="dl-doc surface-card" id="dl-cli">
      <h2>Command line</h2>
      <p>COVAL for Windows already includes <code>coval</code>. Without the app you need Node.js 20+ and Python 3.10+.</p>
      <h3>Install</h3>
      <Code notify={notify}>{`npm install -g ${cliUrl}`}</Code>
      <h3>Score a folder</h3>
      <Code notify={notify}>{`coval scan                        # the folder you are in
coval scan ../other-project       # another folder
coval scan --json                 # for scripts
coval scan --agents performance,scalability`}</Code>
      <p>Output from a small sample project:</p>
      <pre className="dl-output">{`COVAL  repo  overall 52.9

  Test coverage              0  F
      • Add tests for this module  (src/client.py)
  Standards compliance      10  F
      • No linter for python
      • No formatter configured
      • Little type checking
  Scalability               49  D
      • Network call without a timeout  (src/client.py:3)
      • Network call without a timeout  (src/client.py:6)
      • Limited deployment setup
  Performance               70  B
      • I/O inside a loop runs one request at a time  (src/client.py:6)
  Readability             93.1  A
      • Simplify fetch  (src/client.py:3)
      • Simplify add  (src/math_utils.py:1)
  Maintainability           95  A`}</pre>
      <h3>Review a branch</h3>
      <p>Scores the base branch and your code, then shows what changed and which findings your work added.</p>
      <Code notify={notify}>{`coval review                      # your working tree against main
coval review --base develop
coval review --comment            # post the review on the pull request
coval review --fail-under 70 --fail-on-drop 2`}</Code>
      <pre className="dl-output">{`COVAL review  main 75.8 → yours 52.9  -22.9

  Performance              100 →    70  -30
  Scalability               74 →    49  -25
  Readability              100 →  93.1  -6.9
  Test coverage              — →     0
  Maintainability           95 →    95  ±0
  Standards compliance      10 →    10  ±0`}</pre>
      <h3>All options</h3>
      <div className="dl-table"><table><tbody>
        <tr><th scope="row"><code>--base &lt;ref&gt;</code></th><td>Branch or commit to compare against. Default: main.</td></tr>
        <tr><th scope="row"><code>--head &lt;ref&gt;</code></th><td>Review this ref instead of your working tree.</td></tr>
        <tr><th scope="row"><code>--path &lt;repo&gt;</code></th><td>Repository to review. Default: the current folder.</td></tr>
        <tr><th scope="row"><code>--markdown</code></th><td>Print the review as Markdown.</td></tr>
        <tr><th scope="row"><code>--comment</code></th><td>Post or update one comment on the pull request. Needs <code>GITHUB_TOKEN</code>; use <code>--repo owner/name</code> and <code>--pr 12</code> outside GitHub Actions.</td></tr>
        <tr><th scope="row"><code>--fail-under &lt;score&gt;</code></th><td>Exit with code 2 if the score is below this.</td></tr>
        <tr><th scope="row"><code>--fail-on-drop &lt;points&gt;</code></th><td>Exit with code 2 if the score falls by this much.</td></tr>
        <tr><th scope="row"><code>--python &lt;cmd&gt;</code></th><td>Use this Python instead of the bundled engine.</td></tr>
      </tbody></table></div>
      <p>Exit codes: <strong>0</strong> success, <strong>1</strong> error, <strong>2</strong> blocked by a threshold.</p>
      <h3>Use it in GitHub Actions</h3>
      <Code notify={notify}>{`- uses: actions/checkout@v4
  with: { fetch-depth: 0 }
- uses: actions/setup-node@v4
  with: { node-version: 20 }
- uses: actions/setup-python@v5
  with: { python-version: "3.12" }
- run: npm install -g ${cliUrl}
- run: coval review --base origin/\${{ github.base_ref }} --comment --fail-on-drop 5
  env:
    GITHUB_TOKEN: \${{ secrets.GITHUB_TOKEN }}`}</Code>
    </section>

    <section className="dl-doc surface-card" id="dl-agents">
      <h2>The agents</h2>
      <p>Six run on your computer. The web app runs all ten on a GitHub repository and adds fix explanations, score history, sharing and teams.</p>
      <div className="dl-table"><table>
        <thead><tr><th scope="col">Agent</th><th scope="col">What it looks at</th><th scope="col">On your computer</th><th scope="col">Web app</th></tr></thead>
        <tbody>{AGENT_GUIDE.map(([name, detail, local]) => <tr key={name}><th scope="row">{name}</th><td>{detail}</td><td>{local ? "Yes" : "No"}</td><td>Yes</td></tr>)}</tbody>
      </table></div>
    </section>

    <section className="dl-doc surface-card" id="dl-config">
      <h2>Skip files and folders</h2>
      <p>Add <code>.coval.yml</code> to the top of your repository. The app, the extension, the command line and the web app all follow it.</p>
      <Code notify={notify}>{`ignore:
  - vendor
  - "**/*.generated.ts"
  - docs/examples`}</Code>
    </section>

    <section className="dl-doc surface-card" id="dl-help">
      <h2>Help</h2>
      <details><summary>“coval” is not recognised</summary><p>Open a new terminal after installing. If you used npm, check that npm’s global folder is on your PATH.</p></details>
      <details><summary>Python was not found</summary><p>Install Python 3.10 or newer, or point to it: <code>coval scan --python python3</code>, or the <code>coval.pythonPath</code> setting in VS Code.</p></details>
      <details><summary>An agent says it found no source files</summary><p>The folder has no code that agent can read, so it gives no score for it. The other agents still run.</p></details>
      <details><summary>Does COVAL run my code?</summary><p>No. The agents read your files. They never execute your project.</p></details>
    </section>
  </div>;

  if (!standalone) return content;
  return <div className="dl-standalone">
    <header className="dl-bar">
      <Brand onClick={(event) => { event.preventDefault(); window.location.assign("/"); }} />
      <nav><a href="/report/sample">Sample report</a><a href="/pricing.html">Pricing</a><a className="button button-primary" href="/">Sign in</a></nav>
    </header>
    <main>{content}</main>
    <footer><a href="/pricing.html">Pricing</a><a href="/privacy.html">Privacy</a><a href="/report/sample">Sample report</a><span>© COVAL Solutions</span></footer>
  </div>;
}
