/* TimeCop UI — vanilla SPA. No build step, no CDNs, no dependencies.
 * Tabs: Overview | Findings | Toolkit | Codegen | Docs.
 * Tab data is lazy-loaded on first open and cached in memory.
 */
(() => {
  "use strict";

  // Spec helper: every API call carries the XTransformPort marker.
  const api = (p, opts) =>
    fetch(p + (p.includes("?") ? "&" : "?") + "XTransformPort=" + window.XT_PORT, opts).then((r) => {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });

  const SEV_RANK = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
  const FILTERS = ["all", "critical", "high", "medium", "low", "info"];

  const state = {
    report: null,
    codegen: null,
    zones: null,
    migration: null,
    history: null,
    docs: null,
    filter: "all",
    loaded: { overview: false, findings: false, toolkit: false, codegen: false, docs: false },
  };

  const $ = (sel) => document.querySelector(sel);
  const panes = {
    overview: $("#pane-overview"),
    findings: $("#pane-findings"),
    toolkit: $("#pane-toolkit"),
    codegen: $("#pane-codegen"),
    docs: $("#pane-docs"),
    creator: $("#pane-creator") /* __creator_tab_support__ */,
  };
  const errorBanner = $("#error-banner");

  const esc = (s) =>
    String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  function showError(on) {
    errorBanner.classList.toggle("hidden", !on);
  }

  function setVersion(v) {
    const badge = $("#version-badge");
    if (badge && v) badge.textContent = "v" + v;
  }

  const SKELETON_DASH =
    '<div class="skeleton card-skel"></div><div class="skeleton card-skel"></div>' +
    '<div class="skeleton card-skel"></div><div class="skeleton card-skel"></div>' +
    '<div class="skeleton" style="height:260px"></div>';
  const SKELETON_LIST =
    '<div class="skeleton card-skel"></div><div class="skeleton card-skel"></div>' +
    '<div class="skeleton card-skel"></div><div class="skeleton card-skel"></div>';
  const SKELETON_PRE = '<div class="skeleton" style="height:320px"></div>';

  function surfaceTotal(report) {
    return report.census.reduce((n, r) => n + (r.occurrences || 0), 0);
  }

  function statCard(cls, label, value) {
    return (
      '<div class="card stat ' + cls + '">' +
      '<div class="stat-label">' + esc(label) + '</div>' +
      '<div class="stat-value">' + esc(value) + '</div></div>'
    );
  }

  // ── Overview ────────────────────────────────────────────────
  function renderOverview(report) {
    const s = report.stats;
    const infolow = s.bySeverity.info + s.bySeverity.low;
    const surfaces = surfaceTotal(report);

    const censusRows = report.census
      .map(
        (row) =>
          "<tr>" +
          '<td class="key">' + esc(row.kind) + "</td>" +
          '<td class="center">' + row.occurrences + "</td>" +
          (row.flagged > 0
            ? '<td class="center flag-yes">' + row.flagged + "</td>"
            : '<td class="center flag-no">0</td>') +
          "</tr>",
      )
      .join("");

    panes.overview.innerHTML =
      '<div class="toolbar">' +
      "<div>" +
      '<h2 class="h-title">Overview</h2>' +
      '<div class="subtle">scanned ' + esc(report.meta.dir) + " · " + report.meta.filesScanned +
      " files · " + surfaces + " time surfaces</div>" +
      "</div>" +
      '<button class="btn" id="rescan" type="button">↻ Re-scan</button>' +
      '<button class="btn ghost" id="export-json" type="button" title="Download the current report as JSON">⬇ JSON</button>' +
      '<button class="btn ghost" id="export-md" type="button" title="Download the current report as Markdown">⬇ MD</button>' +
      '<button class="btn ghost" id="export-csv" type="button" title="Download the findings as CSV">⬇ CSV</button>' +
      "</div>" +
      '<div class="card target-card">' +
      '<h3 class="card-title">Analyze any project</h3>' +
      '<div class="subtle" style="margin-bottom:8px">Point TimeCop at any project folder on this machine (absolute path, or relative to the TimeCop root) to audit its time &amp; timezone handling — same engine as the CLI.</div>' +
      '<div class="target-row">' +
      '<input id="target-path" class="target-input" type="text" spellcheck="false" placeholder="/home/z/my-project/devtools/pageproof" aria-label="Project folder to analyze" />' +
      '<button class="btn" id="analyze" type="button">Analyze</button>' +
      '<button class="btn ghost" id="scan-demo" type="button" title="Return to the bundled demo fixture">Demo fixture</button>' +
      "</div>" +
      '<div id="target-status" class="subtle" role="status"></div>' +
      "</div>" +
      '<div class="card" id="history-card">' +
      '<h3 class="card-title">Recent scans</h3>' +
      '<div class="subtle" style="margin-bottom:8px">The last scans across every target — click one to reopen its full report.</div>' +
      '<div id="history-list" class="history-list"><div class="subtle">loading…</div></div>' +
      "</div>" +
      '<div class="stats">' +
      statCard("", "Time surfaces", surfaces) +
      statCard("high", "High findings", s.bySeverity.high) +
      statCard("medium", "Medium findings", s.bySeverity.medium) +
      statCard("infolow", "Info & low", infolow) +
      "</div>" +
      '<div class="card">' +
      '<h3 class="card-title">Time-surface census</h3>' +
      '<div class="subtle" style="margin-bottom:8px">Every tracked time API — occurrences vs how many produced a finding.</div>' +
      '<div class="scroll-x">' +
      '<table class="matrix">' +
      "<thead><tr>" +
      "<th>API KIND</th>" +
      '<th class="center">OCCURRENCES</th>' +
      '<th class="center">FLAGGED</th>' +
      "</tr></thead>" +
      "<tbody>" + censusRows + "</tbody>" +
      "</table></div></div>";

    const btn = $("#rescan");
    if (btn) btn.addEventListener("click", onRescan);
    const analyze = $("#analyze");
    if (analyze) analyze.addEventListener("click", onAnalyze);
    const demo = $("#scan-demo");
    if (demo) demo.addEventListener("click", onScanDemo);
    const input = $("#target-path");
    if (input) input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") onAnalyze();
    });
    bindExportButtons();
    loadHistory();
  }

  // ── Export (report download: JSON / Markdown / CSV) ──────────
  async function downloadExport(format) {
    const res = await fetch("/api/export?format=" + format + "&XTransformPort=" + window.XT_PORT);
    if (!res.ok) throw new Error("HTTP " + res.status);
    const blob = await res.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    const names = { json: "timecop-report.json", md: "timecop-report.md", csv: "timecop-findings.csv" };
    a.download = names[format] || "timecop-report.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  function bindExportButtons() {
    const bind = (id, format) => {
      const btn = $(id);
      if (!btn) return;
      btn.addEventListener("click", async () => {
        const label = btn.textContent;
        btn.disabled = true;
        btn.textContent = "…";
        try {
          await downloadExport(format);
          btn.textContent = "✓ downloaded";
        } catch (err) {
          btn.textContent = "✗ failed";
          showError(true);
        } finally {
          setTimeout(() => {
            btn.textContent = label;
            btn.disabled = false;
          }, 1500);
        }
      });
    };
    bind("#export-json", "json");
    bind("#export-md", "md");
    bind("#export-csv", "csv");
  }

  // ── Recent scans (history) ──────────────────────────────────
  function renderHistory(entries) {
    const list = $("#history-list");
    if (!list) return;
    if (!entries || entries.length === 0) {
      list.innerHTML = '<div class="subtle">no scans recorded yet</div>';
      return;
    }
    list.innerHTML = entries
      .map((e) => {
        const t = String(e.at || "").replace("T", " ").slice(0, 19);
        return (
          '<button class="history-item" data-id="' + e.id + '" type="button">' +
          '<span class="history-target">' + esc(e.target) + "</span>" +
          '<span class="history-meta">' + esc(t) + " · " + esc(e.summary) + "</span>" +
          "</button>"
        );
      })
      .join("");
    list.querySelectorAll(".history-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        const entry = (state.history ?? []).find((x) => String(x.id) === btn.dataset.id);
        if (!entry) return;
        applyReport(entry.report);
        const status = $("#target-status");
        if (status) status.textContent = "✓ restored scan #" + entry.id + " — " + entry.target;
      });
    });
  }

  async function loadHistory() {
    try {
      const data = await api("/api/history");
      state.history = data.entries ?? [];
      renderHistory(state.history);
    } catch (err) {
      // history is a pro feature — never break the overview over it
    }
  }

  function applyReport(report) {
    state.report = report;
    state.loaded.overview = true;
    state.loaded.findings = true;
    // Codegen output depends on the report — invalidate the cache.
    state.codegen = null;
    state.loaded.codegen = false;
    // Toolkit data (zone matrix + migration) depends on the report too — invalidate.
    state.zones = null;
    state.migration = null;
    state.loaded.toolkit = false;
    setVersion(report.meta.version);
    renderOverview(report);
    renderFindings(report);
    loadHistory();
  }

  async function scanTarget(body, statusText) {
    const analyze = $("#analyze");
    const demo = $("#scan-demo");
    const status = $("#target-status");
    if (analyze) analyze.disabled = true;
    if (demo) demo.disabled = true;
    if (status) status.textContent = statusText;
    try {
      const report = await api("/api/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      applyReport(report);
      if (status) status.textContent = "✓ scanned " + report.meta.dir + " — " + report.stats.total + " finding(s)";
      showError(false);
    } catch (err) {
      if (status) status.textContent = "✗ " + (err && err.message ? err.message : "scan failed");
      showError(true);
    } finally {
      if (analyze) analyze.disabled = false;
      if (demo) demo.disabled = false;
    }
  }

  async function onAnalyze() {
    const input = $("#target-path");
    const path = input && input.value ? input.value.trim() : "";
    if (!path) {
      const status = $("#target-status");
      if (status) status.textContent = "✗ enter a project folder path first";
      return;
    }
    await scanTarget({ path }, "scanning…");
  }

  async function onScanDemo() {
    const input = $("#target-path");
    if (input) input.value = "";
    const status = $("#target-status");
    if (status) status.textContent = "restoring demo fixture…";
    const analyze = $("#analyze");
    const demo = $("#scan-demo");
    if (analyze) analyze.disabled = true;
    if (demo) demo.disabled = true;
    try {
      const report = await api("/api/scan/reset", { method: "POST" });
      applyReport(report);
      if (status) status.textContent = "✓ demo fixture restored — " + report.stats.total + " finding(s)";
      showError(false);
    } catch (err) {
      if (status) status.textContent = "✗ " + (err && err.message ? err.message : "reset failed");
      showError(true);
    } finally {
      if (analyze) analyze.disabled = false;
      if (demo) demo.disabled = false;
    }
  }

  async function onRescan() {
    const btn = $("#rescan");
    if (btn) btn.disabled = true;
    try {
      const report = await api("/api/scan", { method: "POST" });
      applyReport(report);
      showError(false);
    } catch (err) {
      showError(true);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // ── Findings ────────────────────────────────────────────────
  function renderFindings(report) {
    const counts = report.stats.bySeverity;
    const chips = FILTERS.map((f) => {
      const label = f === "all" ? "All" : f.charAt(0).toUpperCase() + f.slice(1);
      const n = f === "all" ? report.findings.length : counts[f] ?? 0;
      return (
        '<button class="filter-chip ' + (state.filter === f ? "active" : "") +
        '" data-filter="' + f + '" type="button">' + label + " (" + n + ")</button>"
      );
    }).join("");

    const list = report.findings.filter((f) => state.filter === "all" || f.severity === state.filter);
    const cards = list.length
      ? list
          .map(
            (f) =>
              '<div class="finding">' +
              '<div class="finding-head">' +
              '<span class="code-chip ' + f.severity + '">' + esc(f.code) + "</span>" +
              '<span class="finding-title">' + esc(f.title) + "</span>" +
              "</div>" +
              '<div class="finding-msg">' + esc(f.message) + "</div>" +
              '<div class="finding-loc">' + (f.file ? esc(f.file) + ":" + (f.line ?? 0) : "—") + "</div>" +
              '<div class="finding-fix"><span class="arrow">→ Fix:</span> ' + esc(f.fix) + "</div>" +
              "</div>",
          )
          .join("")
      : '<div class="empty">No ' +
        (state.filter === "all" ? "" : esc(state.filter) + " ") +
        "findings — time handling is clean at this severity. 🎉</div>";

    panes.findings.innerHTML =
      '<h2 class="h-title">Findings</h2>' +
      '<div class="filters">' + chips + "</div>" +
      cards;

    panes.findings.querySelectorAll(".filter-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        state.filter = chip.dataset.filter;
        if (state.report) renderFindings(state.report);
      });
    });
  }

  // ── Codegen ─────────────────────────────────────────────────
  function renderCodegen(data) {
    panes.codegen.innerHTML =
      '<div class="toolbar">' +
      "<div>" +
      '<h2 class="h-title">Codegen</h2>' +
      '<div class="subtle">' + esc(data.file) +
      " — safe-time helpers generated for the scanned project (each JSDoc names the T-rule pitfall it prevents)" +
      "</div>" +
      "</div>" +
      '<button class="btn ghost" id="copy-schema" type="button">⧉ Copy</button>' +
      "</div>" +
      '<pre class="code" id="schema-pre">' + esc(data.content) + "</pre>";

    const btn = $("#copy-schema");
    if (btn) {
      btn.addEventListener("click", async () => {
        const text = data.content;
        let ok = false;
        try {
          await navigator.clipboard.writeText(text);
          ok = true;
        } catch (err) {
          // textarea fallback for non-secure contexts
          const ta = document.createElement("textarea");
          ta.value = text;
          ta.style.position = "fixed";
          ta.style.opacity = "0";
          document.body.appendChild(ta);
          ta.select();
          try {
            ok = document.execCommand("copy");
          } catch (err2) {
            ok = false;
          }
          ta.remove();
        }
        btn.textContent = ok ? "✓ Copied" : "✗ Copy failed";
        setTimeout(() => {
          btn.textContent = "⧉ Copy";
        }, 1600);
      });
    }
  }

  // ── Toolkit (zone matrix + legacy migration checklist, v0.2.0) ─
  function renderToolkit(zones, plan) {
    const zoneRows = zones.zones
      .map((z) => {
        const mark = z.valid
          ? '<span class="zone-mark-pass">✓</span>'
          : '<span class="zone-mark-fail">✗</span>';
        return (
          "<tr" + (z.valid ? "" : ' class="zone-invalid"') + ">" +
          '<td class="key">' + esc(z.zone) + "</td>" +
          '<td class="center">' + mark + "</td>" +
          '<td class="center">' + z.occurrences + "</td>" +
          "<td>" + esc(z.offsetLabel || "—") + "</td>" +
          '<td class="center" title="' + esc(z.files.join(", ")) + '">' + z.files.length + "</td>" +
          "</tr>"
        );
      })
      .join("");

    const adviceItems = zones.advice.map((line) => "<li>" + esc(line) + "</li>").join("");
    const t = plan.totals;

    panes.toolkit.innerHTML =
      '<h2 class="h-title">Toolkit</h2>' +
      '<div class="subtle" style="margin-bottom:16px">Zone resolution and legacy-API migration aids for the current scan target.</div>' +
      '<div class="card toolkit-card">' +
      '<h3 class="card-title">Zone matrix</h3>' +
      '<div class="subtle" style="margin-bottom:8px">' + zones.totals.distinctZones + " distinct zone(s) · " +
      zones.totals.invalidLiterals + " invalid · " + zones.totals.occurrences +
      " occurrence(s) · offsets sampled at " + esc(zones.sampleUtcIso) + " — they change with DST.</div>" +
      (zones.zones.length
        ? '<div class="scroll-x">' +
          '<table class="matrix">' +
          "<thead><tr>" +
          "<th>ZONE</th>" +
          "<th>VALID</th>" +
          '<th class="center">OCCURRENCES</th>' +
          "<th>UTC OFFSET (SAMPLED)</th>" +
          '<th class="center">FILES</th>' +
          "</tr></thead>" +
          "<tbody>" + zoneRows + "</tbody>" +
          "</table></div>"
        : '<div class="empty">No tz literals found in this target.</div>') +
      '<ul class="advice-list">' + adviceItems + "</ul>" +
      "</div>" +
      '<div class="card">' +
      '<div class="toolbar">' +
      "<div>" +
      '<h3 class="card-title" style="margin-bottom:2px">Legacy migration checklist</h3>' +
      '<div class="subtle">' + t.moment + " moment · " + t.legacyGetYear + " getYear/setYear · " +
      t.hotspots + " hotspot file(s) · from " + t.findingsTotal + " finding(s) total</div>" +
      "</div>" +
      '<button class="btn ghost" id="copy-migration" type="button">⧉ Copy</button>' +
      "</div>" +
      '<pre class="code" id="migration-pre">' + esc(plan.markdown) + "</pre>" +
      "</div>";

    const btn = $("#copy-migration");
    if (btn) {
      btn.addEventListener("click", async () => {
        const text = plan.markdown;
        let ok = false;
        try {
          await navigator.clipboard.writeText(text);
          ok = true;
        } catch (err) {
          // textarea fallback for non-secure contexts
          const ta = document.createElement("textarea");
          ta.value = text;
          ta.style.position = "fixed";
          ta.style.opacity = "0";
          document.body.appendChild(ta);
          ta.select();
          try {
            ok = document.execCommand("copy");
          } catch (err2) {
            ok = false;
          }
          ta.remove();
        }
        btn.textContent = ok ? "✓ Copied" : "✗ Copy failed";
        setTimeout(() => {
          btn.textContent = "⧉ Copy";
        }, 1600);
      });
    }
  }

  // ── Docs ────────────────────────────────────────────────────
  function renderDocs(data) {
    panes.docs.innerHTML = '<div class="docs">' + data.html + "</div>";
  }

  // ── tab loading (lazy, cached) ──────────────────────────────
  async function loadTab(tab) {
    if (tab === "creator") { state.loaded.creator = true; return; } /* __creator_tab_support__ */
    if (state.loaded[tab]) return;
    const pane = panes[tab];
    pane.innerHTML =
      tab === "overview" ? SKELETON_DASH : tab === "codegen" ? SKELETON_PRE : SKELETON_LIST;
    try {
      if (tab === "overview" || tab === "findings") {
        const report = state.report ?? (await api("/api/report"));
        state.report = report;
        setVersion(report.meta.version);
        if (tab === "overview") renderOverview(report);
        else renderFindings(report);
      } else if (tab === "toolkit") {
        const [zones, migration] = await Promise.all([
          state.zones ?? api("/api/zones"),
          state.migration ?? api("/api/migration"),
        ]);
        state.zones = zones;
        state.migration = migration;
        renderToolkit(zones, migration);
      } else if (tab === "codegen") {
        if (!state.codegen) state.codegen = await api("/api/codegen");
        renderCodegen(state.codegen);
      } else {
        const data = state.docs ?? (await api("/api/docs"));
        state.docs = data;
        renderDocs(data);
      }
      state.loaded[tab] = true;
      showError(false);
    } catch (err) {
      pane.innerHTML = '<div class="empty">Could not load this tab.</div>';
      showError(true);
    }
  }

  function switchTab(tab) {
    document.querySelectorAll(".tab").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tab);
      b.setAttribute("aria-selected", b.dataset.tab === tab ? "true" : "false");
    });
    Object.entries(panes).forEach(([name, el]) => el.classList.toggle("hidden", name !== tab));
    loadTab(tab);
  }

  document.querySelectorAll(".tab").forEach((b) => {
    b.addEventListener("click", () => switchTab(b.dataset.tab));
  });

  switchTab("overview");
})();
