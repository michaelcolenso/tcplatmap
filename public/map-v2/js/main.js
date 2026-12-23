import * as maplibregl from "/vendor/maplibre/maplibre-gl.mjs";
import { dedupeFeaturesByPin, monthsAgoYm, rankSearch, readUrl, sortSalesNewest, writeUrl } from "./utils.js";

const $ = (s) => document.querySelector(s);
const state = { ...readUrl(), selected: null, hovered: null, stacked: [] };
const { Protocol } = window.pmtiles;
const protocol = new Protocol();
maplibregl.addProtocol("pmtiles", protocol.tile);

const PARCEL_FILL_MINZOOM = 9;
const PARCEL_LINES_MINZOOM = 12.5;
const PARCEL_INSPECT_MINZOOM = 13;
const map = new maplibregl.Map({
  container: "map",
  style: "https://tiles.openfreemap.org/styles/positron",
  center: [-85.6206, 44.7631],
  zoom: 14.5,
  minZoom: 9.5,
  maxZoom: 19,
  maxBounds: [[-85.92, 44.48], [-85.24, 45.06]],
  attributionControl: false,
});
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");

let searchRows = [];
let searchPromise = null;
let auctionsLoaded = false;
let salesRequest = 0;
let parcelsLoaded = false;
let parcelsFailed = false;

const colors = {
  residential: "#3d8bc9",
  commercial: "#d67b32",
  industrial: "#8555a5",
  agricultural: "#6f9d55",
  exempt: "#8a9299",
  other: "#c0a34d",
};
const land = ["match", ["get", "class"], ...Object.entries(colors).flat(), "#999"];
const year = ["step", ["coalesce", ["get", "year_built"], 0], "#d6d7d9", 1850, "#6f4e7c", 1900, "#7f5887", 1930, "#97688d", 1960, "#b87e8a", 1990, "#d99d7a", 2010, "#f0c56a"];
const assessed = [
  "case",
  ["<=", ["coalesce", ["get", "assessed"], 0], 0],
  "#d6d7d9",
  ["interpolate", ["linear"], ["get", "assessed"], 1, "#eff6f4", 50000, "#b8ded5", 100000, "#69b9ac", 200000, "#23867e", 500000, "#084c61"],
];
const recentSales = [
  "step",
  ["coalesce", ["get", "last_sale_ym"], 0],
  "#d6d7d9",
  1, "#b8c7c4",
  monthsAgoYm(60), "#69a68b",
  monthsAgoYm(36), "#e5963e",
  monthsAgoYm(12), "#d94f2a",
];
const auctionsFill = [
  "match",
  ["coalesce", ["get", "auction_status"], ""],
  "scheduled", "#d63b2a",
  "completed", "#c98a2e",
  "#d6d7d9",
];

function showStatus(text) {
  const el = $("#status");
  el.textContent = text;
  el.hidden = false;
}

function hideStatus() {
  $("#status").hidden = true;
}

function updateZoomHint() {
  if (parcelsFailed || !parcelsLoaded) return;
  // Colored data lenses remain visible at overview zooms; only prompt to zoom
  // in on neutral parcel outlines where boundaries fade out below z12.5.
  if (state.view === "parcels" && map.getZoom() < PARCEL_LINES_MINZOOM) {
    showStatus("Zoom in to inspect individual parcels.");
  } else {
    hideStatus();
  }
}

function fillExpression() {
  if (state.view === "land-use") return land;
  if (state.view === "assessed-value") return assessed;
  if (state.view === "year-built") return year;
  if (state.view === "recent-sales") return recentSales;
  if (state.view === "auctions") return auctionsFill;
  return "#63818a";
}

function fillOpacityExpression() {
  if (state.view === "auctions") {
    return [
      "case",
      ["boolean", ["feature-state", "selected"], false], 0.78,
      ["!=", ["coalesce", ["get", "auction_status"], ""], ""], 0.76,
      0.06,
    ];
  }
  if (state.view === "parcels") {
    return [
      "interpolate", ["linear"], ["zoom"],
      12.4, 0,
      13, ["case", ["boolean", ["feature-state", "selected"], false], 0.7, 0.08],
    ];
  }
  return [
    "interpolate", ["linear"], ["zoom"],
    9.5, ["case", ["boolean", ["feature-state", "selected"], false], 0.8, 0.72],
    13, ["case", ["boolean", ["feature-state", "selected"], false], 0.75, 0.62],
    16, ["case", ["boolean", ["feature-state", "selected"], false], 0.7, 0.56],
  ];
}

async function ensureAuctionPoints() {
  if (auctionsLoaded || !map.isStyleLoaded()) return;
  auctionsLoaded = true;
  try {
    const r = await fetch("/api/auctions.geojson");
    if (!r.ok) return;
    const data = await r.json();
    if (!map.getSource("auction-points")) {
      map.addSource("auction-points", { type: "geojson", data });
      map.addLayer({
        id: "auction-dots",
        type: "circle",
        source: "auction-points",
        layout: { visibility: state.view === "auctions" ? "visible" : "none" },
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 9.5, 5, 15, 9],
          "circle-color": ["match", ["get", "status"], "scheduled", "#d63b2a", "#c98a2e"],
          "circle-stroke-color": "#fffdf8",
          "circle-stroke-width": 2,
        },
      });
      map.on("click", "auction-dots", (e) => {
        const f = e.features?.[0];
        if (!f) return;
        const [lng, lat] = f.geometry.coordinates;
        goTo({ pin: f.properties.pin, lng, lat });
      });
      map.on("mouseenter", "auction-dots", () => { map.getCanvas().style.cursor = "pointer"; });
      map.on("mouseleave", "auction-dots", () => { map.getCanvas().style.cursor = ""; });
    }
  } catch {
    auctionsLoaded = false;
  }
}

function syncLayers() {
  if (map.getLayer("parcel-fill")) {
    map.setPaintProperty("parcel-fill", "fill-color", fillExpression());
    map.setPaintProperty("parcel-fill", "fill-opacity", fillOpacityExpression());
  }
  if (state.view === "auctions") {
    ensureAuctionPoints();
  }
  if (map.getLayer("auction-dots")) {
    map.setLayoutProperty("auction-dots", "visibility", state.view === "auctions" ? "visible" : "none");
  }
  updateZoomHint();
  renderLegend();
  syncUrl();
}

function syncUrl(push = false) {
  const u = writeUrl({ ...state, parcel: state.selected?.properties?.pin || state.parcel });
  history[push ? "pushState" : "replaceState"]({}, "", u);
}

function addParcelLayers() {
  map.addSource("parcels", { type: "vector", url: "pmtiles:///map-data/parcels.pmtiles", promoteId: "id" });
  map.addLayer({
    id: "parcel-fill",
    type: "fill",
    source: "parcels",
    "source-layer": "parcels",
    minzoom: PARCEL_FILL_MINZOOM,
    paint: {
      "fill-color": fillExpression(),
      "fill-opacity": fillOpacityExpression(),
    },
  });
  map.addLayer({
    id: "parcel-lines",
    type: "line",
    source: "parcels",
    "source-layer": "parcels",
    minzoom: PARCEL_LINES_MINZOOM,
    paint: {
      "line-color": [
        "case",
        ["boolean", ["feature-state", "selected"], false], "#00bce4",
        ["boolean", ["feature-state", "hover"], false], "#087ea4",
        "#52656b",
      ],
      "line-width": [
        "interpolate", ["linear"], ["zoom"],
        PARCEL_LINES_MINZOOM, [
          "case",
          ["boolean", ["feature-state", "selected"], false], 2.5,
          ["boolean", ["feature-state", "hover"], false], 1.4,
          0.35,
        ],
        18, [
          "case",
          ["boolean", ["feature-state", "selected"], false], 3.5,
          ["boolean", ["feature-state", "hover"], false], 2,
          1.1,
        ],
      ],
      "line-opacity": ["interpolate", ["linear"], ["zoom"], PARCEL_LINES_MINZOOM, 0, 13.5, 0.25, 15, 0.5, 18, 0.8],
    },
  });
  if (state.view === "auctions") ensureAuctionPoints();
  restoreParcel();
}

map.on("load", addParcelLayers);
map.on("sourcedata", (e) => {
  if (e.sourceId === "parcels" && e.isSourceLoaded && !parcelsFailed) {
    parcelsLoaded = true;
    updateZoomHint();
  }
});
map.on("zoomend", updateZoomHint);
map.on("error", (e) => {
  const msg = String(e.error?.message || "");
  if (e.sourceId === "parcels" || msg.includes("parcels") || msg.includes("pmtiles")) {
    parcelsFailed = true;
    showStatus("Parcel geometry is temporarily unavailable. The basemap remains usable.");
  }
});

function hitAll(point, touch = false) {
  if (!map.getLayer("parcel-fill")) return [];
  const n = touch ? 12 : 3;
  return dedupeFeaturesByPin(
    map.queryRenderedFeatures([[point.x - n, point.y - n], [point.x + n, point.y + n]], { layers: ["parcel-fill"] })
  );
}

function clearFeature(kind) {
  const f = state[kind];
  if (f && map.getSource("parcels")) {
    map.setFeatureState({ source: "parcels", sourceLayer: "parcels", id: f.id }, { [kind === "selected" ? "selected" : "hover"]: false });
  }
  state[kind] = null;
}

function renderUnitPicker(features, activePin) {
  const el = $("#unit-picker");
  if (!features || features.length <= 1) {
    el.hidden = true;
    el.innerHTML = "";
    return;
  }
  el.hidden = false;
  el.innerHTML = `<p class="eyebrow">Multiple units here (${features.length})</p><div class="unit-list">${features
    .map((f, i) => {
      const p = f.properties;
      const active = p.pin === activePin ? ' aria-current="true"' : "";
      return `<button type="button" data-unit="${i}"${active}><strong>${escapeHtml(p.address || p.pin)}</strong><small>${escapeHtml(p.pin)}</small></button>`;
    })
    .join("")}</div>`;
  el.querySelectorAll("[data-unit]").forEach((btn, i) => {
    btn.onclick = () => select(features[i], { push: true, stacked: features });
  });
}

function select(f, { push = true, stacked = [] } = {}) {
  if (!f) return;
  clearFeature("selected");
  state.selected = f;
  state.parcel = f.properties.pin;
  state.stacked = stacked;
  map.setFeatureState({ source: "parcels", sourceLayer: "parcels", id: f.id }, { selected: true });
  renderUnitPicker(stacked, f.properties.pin);
  openPanel(f.properties);
  syncUrl(push);
}

map.on("mousemove", "parcel-fill", (e) => {
  if (!matchMedia("(hover:hover)").matches) return;
  if (map.getZoom() < PARCEL_INSPECT_MINZOOM) {
    clearFeature("hovered");
    map.getCanvas().style.cursor = state.view === "parcels" ? "" : "zoom-in";
    return;
  }
  const f = e.features[0];
  if (state.hovered?.id !== f.id) {
    clearFeature("hovered");
    state.hovered = f;
    map.setFeatureState({ source: "parcels", sourceLayer: "parcels", id: f.id }, { hover: true });
  }
  map.getCanvas().style.cursor = "pointer";
});
map.on("mouseleave", "parcel-fill", () => {
  clearFeature("hovered");
  map.getCanvas().style.cursor = "";
});
map.on("click", (e) => {
  if (map.getLayer("auction-dots") && map.queryRenderedFeatures(e.point, { layers: ["auction-dots"] }).length) return;
  const hits = hitAll(e.point, e.originalEvent.pointerType === "touch");
  if (!hits.length) return;
  if (map.getZoom() < PARCEL_INSPECT_MINZOOM) {
    map.flyTo({ center: e.lngLat, zoom: 14.5 });
    return;
  }
  select(hits[0], { push: true, stacked: hits });
});

const money = (v) => (Number(v) ? new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(v) : "Unknown");
const escapeHtml = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fact = (a, b) => `<div class="fact"><dt>${escapeHtml(a)}</dt><dd>${escapeHtml(b)}</dd></div>`;

function openPanel(p) {
  $("#panel").hidden = false;
  map.easeTo({
    padding: { right: innerWidth > 700 ? 390 : 0, bottom: innerWidth <= 700 ? innerHeight * 0.4 : 0 },
    duration: matchMedia("(prefers-reduced-motion:reduce)").matches ? 0 : 300,
  });
  const auctionBadge = p.auction_status
    ? `<p class="auction-flag"><strong>Auction (${escapeHtml(p.auction_status)})</strong> · <a href="/auctions">View county auction table ↗</a></p>`
    : "";
  $("#parcel").innerHTML = `
    <h2 id="parcel-heading">${escapeHtml(p.address || "Unknown address")}</h2>
    <div class="pin">Parcel ${escapeHtml(p.pin)} · <a class="record-link" href="/parcel/${encodeURIComponent(p.pin)}">Full record ↗</a></div>
    ${auctionBadge}
    <dl class="facts">
      ${fact("Property class", p.classdesc || p.class)}
      ${fact("Assessed value", money(p.assessed))}
      ${fact("Lot size", p.acreage ? `${Number(p.acreage).toFixed(2)} acres` : "Unknown")}
      ${fact("Year built", p.year_built || "Unknown")}
    </dl>
    <p id="latest-sale">Loading most recent recorded sale…</p>`;
  loadSales(p.pin);
}

async function loadSales(pin) {
  const token = ++salesRequest;
  $("#sales-content").textContent = "Loading…";
  try {
    const r = await fetch(`/api/sales/${encodeURIComponent(pin)}`);
    if (!r.ok) throw Error();
    const data = await r.json();
    if (token !== salesRequest) return;
    const rows = sortSalesNewest(Array.isArray(data.records) ? data.records : []);
    $("#latest-sale").textContent = rows.length ? `Most recent recorded sale: ${money(rows[0].saleprice ?? rows[0].price)}` : "No recorded city sales found.";
    $("#sales-content").innerHTML = rows.length
      ? rows.map((x) => `<div class="sale"><strong>${escapeHtml(x.DateOfSale || x.sale_date || "Date unknown")}</strong> · ${escapeHtml(money(x.saleprice ?? x.price))}</div>`).join("")
      : "No sales history is available for this parcel.";
  } catch {
    if (token !== salesRequest) return;
    $("#latest-sale").textContent = "Sales history is temporarily unavailable.";
    $("#sales-content").innerHTML = '<button type="button" id="sales-retry">Retry sales history</button>';
    $("#sales-retry").onclick = () => loadSales(pin);
  }
}

function closePanel(push = true) {
  clearFeature("selected");
  state.parcel = "";
  state.stacked = [];
  renderUnitPicker([], "");
  $("#panel").hidden = true;
  $("#panel").classList.remove("expanded");
  map.easeTo({ padding: { right: 0, bottom: 0 } });
  syncUrl(push);
}

$("#panel-close").onclick = () => closePanel();
const togglePanelExpand = () => $("#panel").classList.toggle("expanded");
$("#grip").onclick = togglePanelExpand;
$("#grip").addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    togglePanelExpand();
  }
});

const search = $("#search");
const results = $("#results");
let active = -1;

function renderSearchResults() {
  if (!search.value.trim()) {
    closeSearch();
    return;
  }
  if (!searchRows.length && searchPromise) {
    results.innerHTML = "<li>Loading search index…</li>";
    results.hidden = false;
    search.setAttribute("aria-expanded", "true");
    return;
  }
  const rows = rankSearch(searchRows, search.value);
  active = -1;
  search.removeAttribute("aria-activedescendant");
  results.innerHTML = rows.length
    ? rows.map((r, i) => `<li id="result-${i}" role="option" data-i="${i}" aria-selected="false"><strong>${escapeHtml(r.address || "Unknown address")}</strong><small>${escapeHtml(r.pin)}</small></li>`).join("")
    : "<li>No matching parcels found.</li>";
  results.hidden = false;
  search.setAttribute("aria-expanded", "true");
  results.querySelectorAll("[data-i]").forEach((el, i) => {
    el.onclick = () => goTo(rows[i]);
  });
}

function loadSearch() {
  if (searchRows.length) return Promise.resolve();
  if (searchPromise) return searchPromise;
  searchPromise = fetch("/map-data/parcel-search.json")
    .then((r) => {
      if (!r.ok) throw Error();
      return r.json();
    })
    .then((rows) => {
      searchRows = Array.isArray(rows) ? rows : [];
      searchPromise = null;
      if (search.value.trim()) renderSearchResults();
    })
    .catch(() => {
      searchPromise = null;
      search.placeholder = "Search is temporarily unavailable";
      if (search.value.trim()) {
        results.innerHTML = "<li>Search index is temporarily unavailable.</li>";
      }
    });
  return searchPromise;
}

search.addEventListener("focus", loadSearch);
search.addEventListener("input", () => {
  loadSearch();
  renderSearchResults();
});
search.addEventListener("keydown", (e) => {
  const opts = [...results.querySelectorAll("[data-i]")];
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    if (!opts.length) return;
    active = Math.max(0, Math.min(opts.length - 1, active + (e.key === "ArrowDown" ? 1 : -1)));
    opts.forEach((x, i) => x.setAttribute("aria-selected", String(i === active)));
    search.setAttribute("aria-activedescendant", opts[active].id);
    opts[active]?.scrollIntoView({ block: "nearest" });
  }
  if (e.key === "Enter" && opts[active]) opts[active].click();
  if (e.key === "Escape") closeSearch();
});

function closeSearch() {
  results.hidden = true;
  search.setAttribute("aria-expanded", "false");
  search.removeAttribute("aria-activedescendant");
  active = -1;
}

function goTo(r, { push = true } = {}) {
  closeSearch();
  map.flyTo({ center: [r.lng, r.lat], zoom: 17 });
  map.once("idle", () => {
    const f = map.getSource("parcels")
      ? map.querySourceFeatures("parcels", { sourceLayer: "parcels" }).find((x) => x.properties.pin === r.pin)
      : null;
    if (f) select(f, { push });
    else showStatus("Parcel is outside the available geometry.");
  });
}

function restoreParcel() {
  if (!state.parcel) return;
  loadSearch().then(() => {
    const r = searchRows.find((x) => x.pin === state.parcel);
    if (r) goTo(r, { push: false });
    else showStatus("The linked parcel could not be found.");
  });
}

function renderLegend() {
  const l = $("#legend");
  if (state.view === "land-use") {
    l.innerHTML = Object.entries(colors).map(([k, v]) => `<div class="legend-row"><i class="swatch" style="background:${v}"></i>${k}</div>`).join("");
  } else if (state.view === "assessed-value") {
    l.innerHTML = "Assessed-value bands: gray = exempt/no data · under $50k · $50–100k · $100–200k · $200–500k · $500k+";
  } else if (state.view === "year-built") {
    l.innerHTML = "Traverse City parcels · Gray = outside city or unknown · Pre-1900 · 1900–1929 · 1930–1959 · 1960–1989 · 1990–2009 · 2010–present";
  } else if (state.view === "recent-sales") {
    l.innerHTML = [
      ["#d94f2a", "Last 12 months"],
      ["#e5963e", "1–3 years"],
      ["#69a68b", "3–5 years"],
      ["#b8c7c4", "5+ years"],
      ["#d6d7d9", "No city sale recorded"],
    ].map(([c, label]) => `<div class="legend-row"><i class="swatch" style="background:${c}"></i>${label}</div>`).join("");
  } else if (state.view === "auctions") {
    l.innerHTML = [
      ["#d63b2a", "Scheduled tax/foreclosure lot"],
      ["#c98a2e", "Completed / recent lot"],
    ].map(([c, label]) => `<div class="legend-row"><i class="swatch" style="background:${c}"></i>${label}</div>`).join("") + `<p style="margin:6px 0 0"><a href="/auctions">Open full auction list ↗</a></p>`;
  } else {
    l.innerHTML = "Neutral parcel boundaries; zoom in to inspect.";
  }
}

const layers = $("#layers");
const layerButton = $("#layers-button");
function closeLayers() {
  layers.hidden = true;
  layerButton.setAttribute("aria-expanded", "false");
}
layerButton.onclick = () => {
  layers.hidden = !layers.hidden;
  layerButton.setAttribute("aria-expanded", String(!layers.hidden));
};
$("#layers-close").onclick = closeLayers;
document.querySelectorAll('[name="view"]').forEach((x) => {
  x.checked = x.value === state.view;
  x.onchange = () => {
    state.view = x.value;
    syncLayers();
  };
});
document.addEventListener("click", (e) => {
  if (!layers.hidden && !layers.contains(e.target) && e.target !== layerButton) closeLayers();
  if (!results.hidden && !e.target.closest(".search-wrap")) closeSearch();
});
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    search.focus();
    return;
  }
  if (e.key !== "Escape") return;
  if (!layers.hidden) closeLayers();
  else if (!results.hidden) closeSearch();
  else if (!$("#panel").hidden) closePanel();
});
window.addEventListener("popstate", () => {
  const next = readUrl();
  state.view = next.view;
  const radio = document.querySelector(`[name=view][value="${state.view}"]`);
  if (radio) radio.checked = true;
  syncLayers();
  if (!next.parcel) closePanel(false);
  else if (next.parcel !== state.parcel) {
    state.parcel = next.parcel;
    restoreParcel();
  }
});
window.requestIdleCallback?.(() => loadSearch());
renderLegend();
