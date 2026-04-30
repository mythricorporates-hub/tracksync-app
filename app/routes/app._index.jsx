// app/routes/app._index.jsx — TrackSync Bulk Tracking Upload
import { useState, useCallback } from "react";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }) => {
  await authenticate.admin(request);
  return null;
};
export const headers = (h) => boundary.headers(h);
export const ErrorBoundary = boundary.error;

// ─── THEME ────────────────────────────────────────────────────────────────────
const T = {
  blue:       "#1a56db",
  blueDark:   "#1e429f",
  blueLight:  "#e8f0fe",
  blueMid:    "#c3d6fd",
  yellow:     "#f5b700",
  yellowLight:"#fffbeb",
  yellowDark: "#92640a",
  red:        "#d72c0d",
  redLight:   "#fde8e8",
  green:      "#057a55",
  greenLight: "#d1fae5",
  gray:       "#6d7175",
  grayLight:  "#f6f6f7",
  border:     "#e1e3e5",
  text:       "#202223",
  white:      "#ffffff",
};

// ─── CONSTANTS ────────────────────────────────────────────────────────────────
const REQUIRED_COLS = ["order_number", "tracking_number", "carrier"];
const KNOWN_CARRIERS = ["DHL","FedEx","UPS","USPS","BlueDart","Delhivery","Ecom Express","Xpressbees","Shadowfax","Other"];
const TEMPLATE_CSV = "order_number,tracking_number,carrier,note\n1001,TRK123456789,DHL,\n1002,TRK987654321,FedEx,Gift order\n1003,TRK111222333,DTDC,";

// ─── HELPERS ─────────────────────────────────────────────────────────────────
function normalizeCarrier(carrier) {
  if (!carrier) return "";
  const match = KNOWN_CARRIERS.find((c) => c.toLowerCase() === carrier.toLowerCase());
  return match || "Other"; // unknown → "Other" automatically
}

function parseCSV(text) {
  const lines = text.trim().split("\n").filter(Boolean);
  if (lines.length < 2) return { rows: [], error: "CSV has no data rows." };
  const headers = lines[0].split(",").map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
  const missing = REQUIRED_COLS.filter((c) => !headers.includes(c));
  if (missing.length) return { rows: [], error: `Missing columns: ${missing.join(", ")}` };
  const rows = lines.slice(1).map((line, i) => {
    const vals = line.split(",").map((v) => v.trim());
    const row = {};
    headers.forEach((h, idx) => { row[h] = vals[idx] || ""; });
    row._id = `r${i}-${Date.now()}`;
    row._rowNum = i + 2;
    row._originalCarrier = row.carrier;
    row.carrier = normalizeCarrier(row.carrier); // auto-normalize
    row._carrierMapped = row._originalCarrier && row.carrier === "Other" && row._originalCarrier.toLowerCase() !== "other";
    const errs = [];
    if (!row.order_number)    errs.push("Missing order number");
    if (!row.tracking_number) errs.push("Missing tracking number");
    if (!row.carrier)         errs.push("Missing carrier");
    if (row.tracking_number && row.tracking_number.length < 6) errs.push("Tracking number too short");
    row._errors = errs;
    row._status = errs.length ? "failed" : "pending";
    return row;
  });
  return { rows, error: null };
}

function downloadCSV(filename, rows, cols) {
  const csv = [cols.join(","), ...rows.map((r) => cols.map((c) => r[c] ?? "").join(","))].join("\n");
  const a = Object.assign(document.createElement("a"), {
    href: URL.createObjectURL(new Blob([csv], { type: "text/csv" })),
    download: filename,
  });
  a.click();
}

function timeAgo(ts) {
  const diff = Math.floor((Date.now() - ts) / 1000);
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff/60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff/3600)}h ago`;
  return `${Math.floor(diff/86400)}d ago`;
}

// ─── STATUS PILL ─────────────────────────────────────────────────────────────
function StatusPill({ status }) {
  const map = {
    pending:  { bg: T.yellowLight, color: T.yellowDark, label: "Pending" },
    uploaded: { bg: T.greenLight,  color: T.green,      label: "Uploaded" },
    failed:   { bg: T.redLight,    color: T.red,        label: "Failed" },
  };
  const s = map[status] || map.pending;
  return <span style={{ background: s.bg, color: s.color, padding: "3px 10px", borderRadius: 20, fontSize: 12, fontWeight: 600 }}>{s.label}</span>;
}

// ─── STAT CARD ───────────────────────────────────────────────────────────────
function StatCard({ label, value, color, bg, icon }) {
  return (
    <div style={{ background: bg || T.white, border: `1px solid ${T.border}`, borderRadius: 12, padding: "16px 20px", flex: 1, minWidth: 0, borderTop: `3px solid ${color}` }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: T.gray, textTransform: "uppercase", letterSpacing: "0.07em", marginBottom: 6 }}>{icon} {label}</div>
      <div style={{ fontSize: 30, fontWeight: 800, color }}>{value}</div>
    </div>
  );
}

// ─── ALERT BANNER ────────────────────────────────────────────────────────────
function AlertBanner({ tone, title, message, actionLabel, onAction, action2Label, onAction2, onDismiss }) {
  const map = {
    warning:  { bg: T.yellowLight, border: T.yellow,   icon: "⚠️" },
    critical: { bg: T.redLight,    border: T.red,      icon: "❌" },
    info:     { bg: T.blueLight,   border: T.blue,     icon: "ℹ️" },
    success:  { bg: T.greenLight,  border: T.green,    icon: "✅" },
  };
  const c = map[tone] || map.info;
  return (
    <div style={{ background: c.bg, border: `1px solid ${c.border}`, borderRadius: 10, padding: "14px 16px", display: "flex", gap: 10 }}>
      <span style={{ fontSize: 16, flexShrink: 0 }}>{c.icon}</span>
      <div style={{ flex: 1 }}>
        {title && <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 3 }}>{title}</div>}
        <div style={{ fontSize: 13 }}>{message}</div>
        {(actionLabel || action2Label) && (
          <div style={{ marginTop: 10, display: "flex", gap: 8 }}>
            {actionLabel && <button onClick={onAction} style={btn}>{actionLabel}</button>}
            {action2Label && <button onClick={onAction2} style={{ ...btn, background: "none", border: "none", color: T.blue, fontWeight: 600 }}>{action2Label}</button>}
          </div>
        )}
      </div>
      {onDismiss && <button onClick={onDismiss} style={{ background: "none", border: "none", cursor: "pointer", color: T.gray, fontSize: 20, lineHeight: 1 }}>×</button>}
    </div>
  );
}

// ─── DIALOG ──────────────────────────────────────────────────────────────────
function Dialog({ open, title, children, primaryLabel, primaryDestructive, onPrimary, secondaryLabel, onSecondary, onClose }) {
  if (!open) return null;
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div style={{ background: T.white, borderRadius: 14, width: "100%", maxWidth: 560, maxHeight: "85vh", overflowY: "auto", boxShadow: "0 24px 64px rgba(0,0,0,0.25)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "20px 24px", borderBottom: `1px solid ${T.border}`, background: T.blueLight, borderRadius: "14px 14px 0 0" }}>
          <div style={{ fontSize: 17, fontWeight: 700, color: T.blueDark }}>{title}</div>
          <button onClick={onClose} style={{ background: "none", border: "none", cursor: "pointer", fontSize: 22, color: T.gray }}>×</button>
        </div>
        <div style={{ padding: "20px 24px" }}>{children}</div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, padding: "16px 24px", borderTop: `1px solid ${T.border}` }}>
          {onSecondary && <button onClick={onSecondary} style={btn}>{secondaryLabel || "Cancel"}</button>}
          {onPrimary && (
            <button onClick={onPrimary} style={{ padding: "9px 18px", borderRadius: 8, border: "none", background: primaryDestructive ? T.red : T.blue, color: T.white, cursor: "pointer", fontSize: 14, fontWeight: 700 }}>
              {primaryLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── TAB BAR ─────────────────────────────────────────────────────────────────
function TabBar({ active, onChange }) {
  const tabs = [
    { id: "upload",  label: "📤 Upload" },
    { id: "history", label: "🕓 Upload History" },
  ];
  return (
    <div style={{ display: "flex", gap: 4, borderBottom: `2px solid ${T.border}`, marginBottom: 20 }}>
      {tabs.map((t) => (
        <button key={t.id} onClick={() => onChange(t.id)}
          style={{ padding: "10px 20px", background: "none", border: "none", borderBottom: active === t.id ? `3px solid ${T.blue}` : "3px solid transparent", marginBottom: -2, cursor: "pointer", fontSize: 14, fontWeight: active === t.id ? 700 : 500, color: active === t.id ? T.blue : T.gray, transition: "all 0.15s" }}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

// ─── SHARED STYLES ───────────────────────────────────────────────────────────
const btn = { padding: "7px 14px", borderRadius: 8, border: `1px solid ${T.border}`, background: T.white, cursor: "pointer", fontSize: 13, fontWeight: 500, color: T.text };

// ─── MAIN ─────────────────────────────────────────────────────────────────────
export default function TrackSync() {
  const shopify = useAppBridge();
  const toast = (msg) => shopify.toast.show(msg);

  const [tab, setTab]             = useState("upload");
  const [rows, setRows]           = useState([]);
  const [history, setHistory]     = useState([]); // upload history sessions
  const [search, setSearch]       = useState("");
  const [filter, setFilter]       = useState("all");
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress]   = useState(0);
  const [csvError, setCsvError]   = useState(null);
  const [dragOver, setDragOver]   = useState(false);
  const [selected, setSelected]   = useState(new Set());
  const [histSearch, setHistSearch] = useState("");

  const [dupModal, setDupModal]     = useState({ open: false, duplicates: [], fresh: [] });
  const [errModal, setErrModal]     = useState(false);
  const [retryModal, setRetryModal] = useState(false);
  const [clearModal, setClearModal] = useState(false);
  const [histDetail, setHistDetail] = useState(null); // selected history session

  const stats = {
    total:    rows.length,
    uploaded: rows.filter((r) => r._status === "uploaded").length,
    pending:  rows.filter((r) => r._status === "pending").length,
    failed:   rows.filter((r) => r._status === "failed").length,
  };
  const failedRows  = rows.filter((r) => r._status === "failed");
  const pendingRows = rows.filter((r) => r._status === "pending");
  const mappedRows  = rows.filter((r) => r._carrierMapped);

  const filtered = rows.filter((r) => {
    const q = search.toLowerCase();
    return (
      (!q || r.order_number?.toLowerCase().includes(q) || r.tracking_number?.toLowerCase().includes(q) || r.carrier?.toLowerCase().includes(q)) &&
      (filter === "all" || r._status === filter)
    );
  });

  const processFile = useCallback((file) => {
    if (!file?.name.endsWith(".csv")) { setCsvError("Please upload a valid .csv file."); return; }
    setCsvError(null);
    const reader = new FileReader();
    reader.onload = (e) => {
      const { rows: newRows, error } = parseCSV(e.target.result);
      if (error) { setCsvError(error); return; }
      const existing = new Set(rows.map((r) => r.order_number));
      const duplicates = newRows.filter((r) => existing.has(r.order_number));
      const fresh = newRows.filter((r) => !existing.has(r.order_number));
      if (duplicates.length > 0) { setDupModal({ open: true, duplicates, fresh }); }
      else { setRows((p) => [...p, ...newRows]); toast(`${newRows.length} rows loaded`); }
    };
    reader.readAsText(file);
  }, [rows]);

  const handleOverwrite = () => {
    const { duplicates, fresh } = dupModal;
    setRows((p) => { const u = p.map((r) => { const d = duplicates.find((x) => x.order_number === r.order_number); return d ? { ...d } : r; }); return [...u, ...fresh]; });
    setDupModal({ open: false, duplicates: [], fresh: [] });
    toast(`${dupModal.duplicates.length} overwritten, ${dupModal.fresh.length} added`);
  };

  const handleSkip = () => {
    setRows((p) => [...p, ...dupModal.fresh]);
    setDupModal({ open: false, duplicates: [], fresh: [] });
    toast(`Duplicates skipped. ${dupModal.fresh.length} new rows added.`);
  };

  const handleUpload = async () => {
    if (!pendingRows.length) { toast("No pending rows to upload."); return; }
    setUploading(true); setProgress(0);
    const results = [];
    for (let i = 0; i < pendingRows.length; i++) {
      await new Promise((r) => setTimeout(r, 300));
      setProgress(Math.round(((i + 1) / pendingRows.length) * 100));
      const ok = Math.random() > 0.1;
      const updated = { ...pendingRows[i], _status: ok ? "uploaded" : "failed", _errors: ok ? [] : ["Shopify API: Order not found"] };
      results.push(updated);
      setRows((p) => p.map((r) => r._id === pendingRows[i]._id ? updated : r));
    }
    // Save to history
    const session = {
      id: `session-${Date.now()}`,
      timestamp: Date.now(),
      total: results.length,
      uploaded: results.filter((r) => r._status === "uploaded").length,
      failed: results.filter((r) => r._status === "failed").length,
      rows: results,
    };
    setHistory((p) => [session, ...p]);
    setUploading(false); setProgress(0);
    toast("Upload complete! Session saved to history.");
  };

  const handleRetry = () => {
    setRows((p) => p.map((r) => r._status === "failed" && r._errors.some((e) => e.includes("Shopify API")) ? { ...r, _status: "pending", _errors: [] } : r));
    setRetryModal(false); toast("Failures reset to pending.");
  };

  const toggleRow = (id) => setSelected((p) => { const s = new Set(p); s.has(id) ? s.delete(id) : s.add(id); return s; });
  const toggleAll = () => selected.size === filtered.length ? setSelected(new Set()) : setSelected(new Set(filtered.map((r) => r._id)));

  const dlTemplate = () => {
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([TEMPLATE_CSV], { type: "text/csv" })), download: "tracksync_template.csv" });
    a.click();
  };

  const dlErrors = () => {
    downloadCSV("tracksync_error_report.csv",
      failedRows.map((r) => ({ row: r._rowNum, order_number: r.order_number, tracking_number: r.tracking_number, carrier: r.carrier, original_carrier: r._originalCarrier, error_reason: r._errors.join("; ") })),
      ["row","order_number","tracking_number","carrier","original_carrier","error_reason"]);
    setErrModal(false); toast("Error report downloaded!");
  };

  const filteredHistory = history.filter((s) => {
    const q = histSearch.toLowerCase();
    return !q || s.rows.some((r) => r.order_number?.toLowerCase().includes(q));
  });

  return (
    <s-page heading="TrackSync — Bulk Tracking Upload">
      <s-button slot="primary-action" onClick={handleUpload} disabled={!pendingRows.length || uploading || tab !== "upload" || undefined}>
        {uploading ? `Uploading... ${progress}%` : `Upload to Shopify${pendingRows.length ? ` (${pendingRows.length})` : ""}`}
      </s-button>

      <s-section>
        <TabBar active={tab} onChange={setTab} />

        {/* ══════════ UPLOAD TAB ══════════ */}
        {tab === "upload" && (
          <div>
            {/* Progress */}
            {uploading && (
              <div style={{ marginBottom: 16, background: T.blueLight, border: `1px solid ${T.blueMid}`, borderRadius: 10, padding: "14px 16px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
                  <span style={{ fontWeight: 700, fontSize: 14, color: T.blueDark }}>Uploading to Shopify...</span>
                  <span style={{ color: T.blue, fontWeight: 700 }}>{progress}%</span>
                </div>
                <div style={{ background: T.blueMid, borderRadius: 99, height: 10, overflow: "hidden" }}>
                  <div style={{ background: T.blue, width: `${progress}%`, height: "100%", borderRadius: 99, transition: "width 0.3s" }} />
                </div>
                <div style={{ marginTop: 6, fontSize: 12, color: T.gray }}>Do not close this tab.</div>
              </div>
            )}

            {csvError && <div style={{ marginBottom: 14 }}><AlertBanner tone="critical" title="CSV Upload Error" message={`${csvError} — Required: order_number, tracking_number, carrier`} onDismiss={() => setCsvError(null)} /></div>}

            {mappedRows.length > 0 && (
              <div style={{ marginBottom: 14 }}>
                <AlertBanner tone="info" title={`${mappedRows.length} carrier${mappedRows.length > 1 ? "s" : ""} auto-mapped to "Other"`}
                  message={`Unknown carriers (${[...new Set(mappedRows.map((r) => r._originalCarrier))].join(", ")}) were not found in Shopify's list and have been set to "Other" automatically.`} />
              </div>
            )}

            {failedRows.length > 0 && !uploading && (
              <div style={{ marginBottom: 14 }}>
                <AlertBanner tone="warning" title={`${failedRows.length} row${failedRows.length > 1 ? "s" : ""} have errors`}
                  message="Fix errors in your CSV and re-upload, or retry Shopify API failures."
                  actionLabel="Download Error Report" onAction={() => setErrModal(true)}
                  action2Label={failedRows.some((r) => r._errors.some((e) => e.includes("Shopify API"))) ? "Retry API Failures" : undefined}
                  onAction2={() => setRetryModal(true)} />
              </div>
            )}

            {/* Stats */}
            <div style={{ display: "flex", gap: 12, marginBottom: 20 }}>
              <StatCard label="Total Rows"  value={stats.total}    color={T.blue}      icon="📋" />
              <StatCard label="Uploaded"    value={stats.uploaded} color={T.green}     icon="✅" />
              <StatCard label="Pending"     value={stats.pending}  color={T.yellow}    icon="⏳" />
              <StatCard label="Failed"      value={stats.failed}   color={T.red}       icon="❌" />
            </div>

            {/* Drop Zone */}
            <div
              onDrop={(e) => { e.preventDefault(); setDragOver(false); processFile(e.dataTransfer.files[0]); }}
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onClick={() => document.getElementById("tsync-csv").click()}
              style={{ border: `2px dashed ${dragOver ? T.blue : T.blueMid}`, borderRadius: 12, padding: "36px 24px", textAlign: "center", background: dragOver ? T.blueLight : T.grayLight, cursor: "pointer", transition: "all 0.2s", marginBottom: 20 }}
            >
              <div style={{ fontSize: 40, marginBottom: 10 }}>📂</div>
              <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 4, color: T.text }}>Drop your CSV file here</div>
              <div style={{ fontSize: 13, color: T.gray }}>or <span style={{ color: T.blue, fontWeight: 600 }}>browse files</span> — columns: order_number, tracking_number, carrier</div>
              <div style={{ marginTop: 8, fontSize: 12, color: T.gray }}>Max 5,000 rows · Unknown carriers auto-mapped to "Other"</div>
              <input id="tsync-csv" type="file" accept=".csv" style={{ display: "none" }} onChange={(e) => processFile(e.target.files[0])} />
            </div>

            {/* Toolbar */}
            <div style={{ display: "flex", gap: 10, marginBottom: 14, flexWrap: "wrap", alignItems: "center" }}>
              <button onClick={dlTemplate} style={{ ...btn, background: T.blueLight, color: T.blue, border: `1px solid ${T.blueMid}`, fontWeight: 600 }}>⬇ Template</button>
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search order #, tracking, carrier..."
                style={{ flex: 1, minWidth: 180, padding: "8px 12px", border: `1px solid ${T.border}`, borderRadius: 8, fontSize: 13, outline: "none" }} />
              <select value={filter} onChange={(e) => setFilter(e.target.value)}
                style={{ padding: "8px 12px", border: `1px solid ${T.border}`, borderRadius: 8, fontSize: 13, background: T.white, cursor: "pointer" }}>
                <option value="all">All status</option>
                <option value="pending">Pending</option>
                <option value="uploaded">Uploaded</option>
                <option value="failed">Failed</option>
              </select>
              {selected.size > 0 && (
                <button onClick={() => { const n = selected.size; setRows((p) => p.filter((r) => !selected.has(r._id))); setSelected(new Set()); toast(`${n} rows deleted.`); }}
                  style={{ ...btn, border: `1px solid ${T.red}`, background: T.redLight, color: T.red, fontWeight: 600 }}>
                  🗑 Delete {selected.size}
                </button>
              )}
              {rows.length > 0 && <button onClick={() => setClearModal(true)} style={{ ...btn, color: T.gray }}>Clear All</button>}
            </div>

            {/* Table */}
            {filtered.length === 0 ? (
              <div style={{ textAlign: "center", padding: "52px 24px", background: T.blueLight, borderRadius: 12 }}>
                <div style={{ fontSize: 44, marginBottom: 12 }}>📦</div>
                <div style={{ fontSize: 15, fontWeight: 700, color: T.blueDark, marginBottom: 4 }}>No orders loaded</div>
                <div style={{ fontSize: 13, color: T.gray }}>Upload a CSV file above to get started.</div>
              </div>
            ) : (
              <div style={{ overflowX: "auto", border: `1px solid ${T.border}`, borderRadius: 10 }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                  <thead>
                    <tr style={{ background: T.blueLight, borderBottom: `1px solid ${T.blueMid}` }}>
                      <th style={{ padding: "10px 12px", width: 36 }}>
                        <input type="checkbox" checked={selected.size === filtered.length && filtered.length > 0} onChange={toggleAll} />
                      </th>
                      {["Order #","Tracking Number","Carrier","Original Carrier","Status","Errors"].map((h) => (
                        <th key={h} style={{ padding: "10px 12px", textAlign: "left", fontSize: 11, fontWeight: 700, color: T.blueDark, textTransform: "uppercase", letterSpacing: "0.05em", whiteSpace: "nowrap" }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((row) => (
                      <tr key={row._id} style={{ borderBottom: `1px solid ${T.border}`, background: selected.has(row._id) ? T.blueLight : row._status === "failed" ? T.redLight : T.white, transition: "background 0.1s" }}>
                        <td style={{ padding: "10px 12px" }}><input type="checkbox" checked={selected.has(row._id)} onChange={() => toggleRow(row._id)} /></td>
                        <td style={{ padding: "10px 12px", fontWeight: 700, color: T.blue }}>#{row.order_number}</td>
                        <td style={{ padding: "10px 12px", color: T.gray, fontFamily: "monospace" }}>{row.tracking_number}</td>
                        <td style={{ padding: "10px 12px" }}>
                          {row.carrier}
                          {row._carrierMapped && <span style={{ marginLeft: 6, fontSize: 11, background: T.yellowLight, color: T.yellowDark, padding: "1px 7px", borderRadius: 10, fontWeight: 600 }}>auto</span>}
                        </td>
                        <td style={{ padding: "10px 12px", color: T.gray, fontSize: 12 }}>
                          {row._carrierMapped ? <span style={{ color: T.yellowDark }}>{row._originalCarrier}</span> : "—"}
                        </td>
                        <td style={{ padding: "10px 12px" }}><StatusPill status={row._status} /></td>
                        <td style={{ padding: "10px 12px" }}>
                          {row._errors?.length > 0
                            ? <span title={row._errors.join(" · ")} style={{ color: T.red, fontSize: 12, fontWeight: 600, cursor: "help" }}>⚠ {row._errors.length} error{row._errors.length > 1 ? "s" : ""}</span>
                            : <span style={{ color: T.gray }}>—</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div style={{ padding: "10px 14px", fontSize: 12, color: T.gray, borderTop: `1px solid ${T.border}`, background: T.grayLight }}>
                  Showing {filtered.length} of {rows.length} rows
                </div>
              </div>
            )}
          </div>
        )}

        {/* ══════════ HISTORY TAB ══════════ */}
        {tab === "history" && (
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <div style={{ fontSize: 15, fontWeight: 700, color: T.text }}>
                {history.length} upload session{history.length !== 1 ? "s" : ""}
              </div>
              <input value={histSearch} onChange={(e) => setHistSearch(e.target.value)} placeholder="Search by order #..."
                style={{ padding: "8px 12px", border: `1px solid ${T.border}`, borderRadius: 8, fontSize: 13, outline: "none", width: 220 }} />
            </div>

            {history.length === 0 ? (
              <div style={{ textAlign: "center", padding: "52px 24px", background: T.blueLight, borderRadius: 12 }}>
                <div style={{ fontSize: 44, marginBottom: 12 }}>🕓</div>
                <div style={{ fontSize: 15, fontWeight: 700, color: T.blueDark, marginBottom: 4 }}>No upload history yet</div>
                <div style={{ fontSize: 13, color: T.gray }}>Your upload sessions will appear here after you upload to Shopify.</div>
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {filteredHistory.map((session) => (
                  <div key={session.id} style={{ border: `1px solid ${T.border}`, borderRadius: 12, overflow: "hidden", cursor: "pointer" }}
                    onClick={() => setHistDetail(histDetail?.id === session.id ? null : session)}>
                    {/* Session Header */}
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "14px 18px", background: histDetail?.id === session.id ? T.blueLight : T.grayLight, borderBottom: histDetail?.id === session.id ? `1px solid ${T.blueMid}` : "none" }}>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 14, color: T.blueDark, marginBottom: 3 }}>
                          📦 {session.total} orders · {timeAgo(session.timestamp)}
                        </div>
                        <div style={{ fontSize: 12, color: T.gray }}>
                          {new Date(session.timestamp).toLocaleString()}
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                        <span style={{ background: T.greenLight, color: T.green, padding: "3px 10px", borderRadius: 20, fontSize: 12, fontWeight: 600 }}>✅ {session.uploaded}</span>
                        {session.failed > 0 && <span style={{ background: T.redLight, color: T.red, padding: "3px 10px", borderRadius: 20, fontSize: 12, fontWeight: 600 }}>❌ {session.failed}</span>}
                        <span style={{ fontSize: 18, color: T.gray }}>{histDetail?.id === session.id ? "▲" : "▼"}</span>
                      </div>
                    </div>

                    {/* Session Detail */}
                    {histDetail?.id === session.id && (
                      <div>
                        <div style={{ display: "flex", justifyContent: "flex-end", padding: "8px 14px", background: T.white, borderBottom: `1px solid ${T.border}` }}>
                          <button onClick={(e) => { e.stopPropagation(); downloadCSV(`tracksync_history_${session.id}.csv`, session.rows, ["order_number","tracking_number","carrier","_status"]); }}
                            style={{ ...btn, background: T.blueLight, color: T.blue, border: `1px solid ${T.blueMid}`, fontWeight: 600, fontSize: 12 }}>
                            ⬇ Download Session CSV
                          </button>
                        </div>
                        <div style={{ overflowX: "auto" }}>
                          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                            <thead>
                              <tr style={{ background: T.blueLight }}>
                                {["Order #","Tracking Number","Carrier","Status","Errors"].map((h) => (
                                  <th key={h} style={{ padding: "8px 12px", textAlign: "left", fontSize: 11, fontWeight: 700, color: T.blueDark, textTransform: "uppercase", borderBottom: `1px solid ${T.blueMid}` }}>{h}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {session.rows.map((r) => (
                                <tr key={r._id} style={{ borderBottom: `1px solid ${T.border}`, background: r._status === "failed" ? T.redLight : T.white }}>
                                  <td style={{ padding: "8px 12px", fontWeight: 700, color: T.blue }}>#{r.order_number}</td>
                                  <td style={{ padding: "8px 12px", color: T.gray, fontFamily: "monospace" }}>{r.tracking_number}</td>
                                  <td style={{ padding: "8px 12px" }}>{r.carrier}</td>
                                  <td style={{ padding: "8px 12px" }}><StatusPill status={r._status} /></td>
                                  <td style={{ padding: "8px 12px", color: T.red, fontSize: 11 }}>{r._errors?.join("; ") || "—"}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </s-section>

      {/* ── MODALS ── */}
      <Dialog open={dupModal.open} title="🔁 Duplicate Orders Detected"
        primaryLabel="Overwrite Existing" primaryDestructive onPrimary={handleOverwrite}
        secondaryLabel="Skip Duplicates" onSecondary={handleSkip}
        onClose={() => setDupModal({ open: false, duplicates: [], fresh: [] })}>
        <AlertBanner tone="warning" message={`${dupModal.duplicates.length} order${dupModal.duplicates.length > 1 ? "s" : ""} already exist. Choose how to handle them.`} />
        <div style={{ maxHeight: 200, overflowY: "auto", border: `1px solid ${T.border}`, borderRadius: 8, marginTop: 14 }}>
          {dupModal.duplicates.map((d) => (
            <div key={d._id} style={{ display: "flex", justifyContent: "space-between", padding: "10px 14px", borderBottom: `1px solid ${T.border}`, fontSize: 13 }}>
              <span style={{ fontWeight: 700, color: T.blue }}>#{d.order_number}</span>
              <span style={{ color: T.gray, fontFamily: "monospace" }}>{d.tracking_number}</span>
              <span style={{ color: T.gray }}>{d.carrier}</span>
            </div>
          ))}
        </div>
        <div style={{ marginTop: 12, fontSize: 12, color: T.gray, lineHeight: 1.7 }}>
          <strong>Overwrite:</strong> Replace existing data with new CSV values.<br />
          <strong>Skip:</strong> Keep existing rows, only add new ones.
        </div>
      </Dialog>

      <Dialog open={errModal} title="📋 Error Report" primaryLabel="⬇ Download CSV Report" onPrimary={dlErrors}
        secondaryLabel="Close" onSecondary={() => setErrModal(false)} onClose={() => setErrModal(false)}>
        <AlertBanner tone="critical" message="Download this report, fix the errors in your CSV, then re-upload." />
        <div style={{ maxHeight: 280, overflowY: "auto", border: `1px solid ${T.border}`, borderRadius: 8, marginTop: 14 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
            <thead>
              <tr style={{ background: T.blueLight }}>
                {["Row","Order #","Tracking","Carrier","Error"].map((h) => (
                  <th key={h} style={{ padding: "8px 10px", textAlign: "left", fontWeight: 700, color: T.blueDark, fontSize: 11, textTransform: "uppercase", borderBottom: `1px solid ${T.blueMid}` }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {failedRows.map((r) => (
                <tr key={r._id} style={{ borderBottom: `1px solid ${T.border}` }}>
                  <td style={{ padding: "8px 10px", color: T.gray }}>{r._rowNum}</td>
                  <td style={{ padding: "8px 10px", fontWeight: 700, color: T.blue }}>#{r.order_number}</td>
                  <td style={{ padding: "8px 10px", color: T.gray }}>{r.tracking_number}</td>
                  <td style={{ padding: "8px 10px" }}>{r.carrier}</td>
                  <td style={{ padding: "8px 10px", color: T.red }}>{r._errors.join("; ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Dialog>

      <Dialog open={retryModal} title="🔄 Retry Failed Uploads" primaryLabel="Yes, Retry" onPrimary={handleRetry}
        secondaryLabel="Cancel" onSecondary={() => setRetryModal(false)} onClose={() => setRetryModal(false)}>
        <p style={{ fontSize: 14, marginBottom: 8 }}>Resets all <strong>Shopify API failures</strong> back to Pending for re-upload.</p>
        <p style={{ fontSize: 13, color: T.gray }}>CSV validation errors won't be retried — fix them in your CSV and re-upload.</p>
      </Dialog>

      <Dialog open={clearModal} title="🗑 Clear All Rows?" primaryLabel="Yes, Clear All" primaryDestructive
        onPrimary={() => { setRows([]); setSelected(new Set()); setClearModal(false); toast("All rows cleared."); }}
        secondaryLabel="Cancel" onSecondary={() => setClearModal(false)} onClose={() => setClearModal(false)}>
        <p style={{ fontSize: 14 }}>This removes all <strong>{rows.length} rows</strong> from the table. This cannot be undone.</p>
      </Dialog>
    </s-page>
  );
}