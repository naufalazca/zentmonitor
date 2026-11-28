"use strict";

const $ = (s) => document.querySelector(s);
const AUTO_MS = 5000;

const params = new URLSearchParams(location.search);
const state = {
  base: localStorage.getItem("zent_base") || "http://localhost:8080",
  targetId: params.get("target_id") || localStorage.getItem("zent_target") || "",
  idx: params.get("ifindex") || "",
  name: params.get("name") || "",
  rangeMs: 3600000,
  timer: null,
};

init();

function init() {
  $("#base").value = state.base;
  $("#base").addEventListener("change", (e) => {
    state.base = e.target.value.trim().replace(/\/+$/, "");
    localStorage.setItem("zent_base", state.base);
    load();
  });

  const title = state.name || ("if" + state.idx);
  $("#ifname").textContent = title;
  $("#title").textContent = "Traffic · " + title;
  $("#sub").textContent = state.targetId ? "target " + state.targetId : "target tidak diketahui";

  $("#ranges").querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.rangeMs = Number(btn.dataset.ms);
      markActive();
      load();
    });
  });
  markActive();

  if (!state.targetId || !state.idx) {
    $("#status").textContent = "parameter target_id / ifindex tidak lengkap";
    $("#status").className = "status err";
    return;
  }
  load();
  state.timer = setInterval(load, AUTO_MS);
}

function markActive() {
  $("#ranges").querySelectorAll("button").forEach((btn) => {
    btn.classList.toggle("active", Number(btn.dataset.ms) === state.rangeMs);
  });
}

function setStatus(msg, cls = "") {
  const el = $("#status");
  el.textContent = msg;
  el.className = "status " + cls;
}

async function api(path) {
  const res = await fetch(state.base + path, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.json();
}

async function load() {
  const to = Date.now();
  const from = to - state.rangeMs;
  const id = encodeURIComponent(state.targetId);
  const q = (metric) =>
    api(
      `/api/metrics?target_id=${id}&metric=${metric}` +
        `&from=${encodeURIComponent(new Date(from).toISOString())}` +
        `&to=${encodeURIComponent(new Date(to).toISOString())}&limit=5000`
    );
  try {
    const [inRows, outRows] = await Promise.all([q("ifInOctets"), q("ifOutOctets")]);
    const inC = filterIdx(inRows);
    const outC = filterIdx(outRows);
    renderStats(inC, outC);
    renderChart(toRates(inC), toRates(outC), from, to);
    setStatus("diperbarui " + new Date().toLocaleTimeString(), "ok");
  } catch (err) {
    setStatus("error: " + err.message, "err");
  }
}

function filterIdx(rows) {
  return (rows || [])
    .filter((r) => r.labels && String(r.labels.ifIndex) === String(state.idx))
    .map((r) => ({ t: Date.parse(r.ts), v: Number(r.value) }))
    .filter((p) => !Number.isNaN(p.t) && !Number.isNaN(p.v))
    .sort((a, b) => a.t - b.t);
}

function toRates(series) {
  const out = [];
  for (let i = 1; i < series.length; i++) {
    const dt = (series[i].t - series[i - 1].t) / 1000;
    if (dt <= 0) continue;
    let dv = series[i].v - series[i - 1].v;
    if (dv < 0) dv = 0; // counter reset/wrap
    out.push({ t: series[i].t, v: (dv / dt) * 8 }); // bytes/s → bits/s
  }
  return out;
}

function total(counter) {
  if (counter.length < 2) return 0;
  const d = counter[counter.length - 1].v - counter[0].v;
  return d > 0 ? d : 0;
}

function renderStats(inC, outC) {
  const inR = toRates(inC);
  const outR = toRates(outC);
  const curIn = inR.length ? inR[inR.length - 1].v : 0;
  const curOut = outR.length ? outR[outR.length - 1].v : 0;
  const stats = [
    ["RX sekarang", speed(curIn)],
    ["TX sekarang", speed(curOut)],
    ["RX total", bytes(total(inC))],
    ["TX total", bytes(total(outC))],
    ["Sampel", String(Math.max(inC.length, outC.length))],
  ];
  $("#stats").innerHTML = stats
    .map(([k, v]) => `<div class="stat"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div></div>`)
    .join("");
}

function renderChart(ins, outs, from, to) {
  const wrap = $("#chart");
  if (ins.length < 2 && outs.length < 2) {
    wrap.innerHTML = '<div class="empty">Belum ada data pada rentang waktu ini. Tunggu polling berikutnya.</div>';
    return;
  }

  const W = 900, H = 340, padL = 64, padR = 16, padT = 16, padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const all = ins.concat(outs).map((p) => p.v);
  const max = niceMax(Math.max(1, ...all));
  const span = Math.max(1, to - from);

  const px = (t) => padL + ((t - from) / span) * plotW;
  const py = (v) => H - padB - (v / max) * plotH;
  const clampX = (x) => Math.max(padL, Math.min(W - padR, x));
  const clampY = (y) => Math.max(padT, Math.min(H - padB, y));
  const line = (s) => s.map((p) => `${clampX(px(p.t)).toFixed(1)},${clampY(py(p.v)).toFixed(1)}`).join(" ");

  let grid = "";
  for (let i = 0; i <= 4; i++) {
    const v = (max * i) / 4;
    const y = py(v);
    grid += `<line class="chart-grid" x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" />`;
    grid += `<text class="chart-axis" x="${padL - 8}" y="${y + 4}" text-anchor="end">${esc(speed(v))}</text>`;
    const t = from + (span * i) / 4;
    const x = px(t);
    grid += `<line class="chart-grid" x1="${x}" y1="${padT}" x2="${x}" y2="${H - padB}" />`;
    grid += `<text class="chart-axis" x="${x}" y="${H - padB + 16}" text-anchor="middle">${esc(fmtTime(t, span))}</text>`;
  }

  const rxC = ins.length >= 2 ? `<polyline class="chart-line-rx" points="${line(ins)}" />` : "";
  const txC = outs.length >= 2 ? `<polyline class="chart-line-tx" points="${line(outs)}" />` : "";

  wrap.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Grafik traffic">
    ${grid}${rxC}${txC}
  </svg>`;
}

/* ---- helpers ---- */

function niceMax(v) {
  if (v <= 0) return 1;
  const pow = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / pow;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return step * pow;
}

function fmtTime(t, span) {
  const d = new Date(t);
  const hm = d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
  if (span > 36 * 3600 * 1000) {
    return d.toLocaleDateString("id-ID", { day: "2-digit", month: "short" }) + " " + hm;
  }
  return hm;
}

function speed(v) {
  const b = Number(v);
  if (!b || b <= 0) return "0 bps";
  if (b >= 1e9) return (b / 1e9).toFixed(b % 1e9 ? 1 : 0) + " Gbps";
  if (b >= 1e6) return (b / 1e6).toFixed(b % 1e6 ? 1 : 0) + " Mbps";
  if (b >= 1e3) return (b / 1e3).toFixed(0) + " kbps";
  return b + " bps";
}

function bytes(n) {
  if (n === null || n === undefined) return "—";
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = Number(n);
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return v.toFixed(i ? 1 : 0) + " " + u[i];
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
