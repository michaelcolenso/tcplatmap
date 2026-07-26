(() => {
  "use strict";

  const elProperty = document.getElementById("property");
  const elSalesHistory = document.getElementById("saleshistory");
  const elTbody = document.getElementById("tbody");
  const elSheet = document.getElementById("sheet");
  const elSheetBody = document.getElementById("sheetBody");
  const elSheetGrip = document.getElementById("sheetGrip");
  const elSheetClose = document.getElementById("sheetClose");
  const elStatus = document.getElementById("status");
  const elStatusText = document.getElementById("statusText");
  const elStatusRetry = document.getElementById("statusRetry");
  const elHint = document.getElementById("hint");
  const elHintDismiss = document.getElementById("hintDismiss");
  const elSearch = document.getElementById("search");
  const elSearchClear = document.getElementById("searchClear");
  const elSearchResults = document.getElementById("searchResults");
  const elLegendToggle = document.getElementById("legendToggle");
  const elLegendPanel = document.getElementById("legendPanel");

  const DOWNTOWN = [44.7631, -85.6206];
  /*
   * Zoom 17 is the shallowest level at which a typical city lot is a usable
   * touch target; the old county-wide fitBounds rendered them ~2px across.
   */
  const DEFAULT_ZOOM = 17;
  /* Radius, in screen pixels, within which a near-miss tap still selects. */
  const TAP_TOLERANCE_PX = 22;
  const MAX_RESULTS = 10;

  const canHover =
    window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  const isPhoneLayout = () => window.matchMedia("(max-width: 640px)").matches;

  const fmtMoney = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  });
  const fmtAcres = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
  const fmtDate = new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

  // ------------------------------------------------------------- utilities

  function escapeHtml(s) {
    return String(s)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function normalizePin(pin) {
    const p = String(pin ?? "").trim();
    if (!p) return null;
    if (p.startsWith("28-")) return p;
    return `28-${p}`;
  }

  function parseLegacyDate(s) {
    const t = String(s ?? "").trim();
    const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
    if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t);
    if (!m) return null;
    const [, mm, dd, yyyy] = m.map(Number);
    if (!Number.isFinite(mm) || !Number.isFinite(dd) || !Number.isFinite(yyyy)) return null;
    return new Date(yyyy, mm - 1, dd);
  }

  function isValidDate(d) {
    return d instanceof Date && !Number.isNaN(d.getTime());
  }

  // --------------------------------------------------------- status banner

  function showStatus(text, { error = false, retry = false } = {}) {
    elStatusText.textContent = text;
    elStatus.classList.toggle("is-error", error);
    elStatusRetry.hidden = !retry;
    elStatus.hidden = false;
  }

  function hideStatus() {
    elStatus.hidden = true;
  }

  // ------------------------------------------------------ the details sheet

  let sheetState = "closed"; // "closed" | "peek" | "full"

  /*
   * Publish the sheet's height so the map's own controls (zoom, attribution)
   * can sit above it. Only a full-width sheet pinned to the bottom edge covers
   * them — the desktop and landscape layouts put the panel elsewhere.
   */
  function syncMapChrome() {
    let lift = 0;
    let inset = 0;
    if (!elSheet.hidden) {
      const r = elSheet.getBoundingClientRect();
      const spansWidth = r.left <= 2 && r.right >= window.innerWidth - 2;
      const onRightEdge = r.right >= window.innerWidth - 2 && !spansWidth;
      if (r.bottom >= window.innerHeight - 2 && spansWidth) lift = r.height;
      // Landscape phones dock the panel to the right edge instead.
      if (onRightEdge && r.bottom >= window.innerHeight - 2) inset = r.width;
    }
    const root = document.documentElement.style;
    root.setProperty("--sheet-h", `${Math.round(lift)}px`);
    root.setProperty("--sheet-w", `${Math.round(inset)}px`);
  }

  function openSheet() {
    elSheet.hidden = false;
    elSheet.setAttribute("aria-hidden", "false");
    elSheet.style.height = "";
    elSheet.classList.remove("is-full");
    sheetState = "peek";
    syncMapChrome();
  }

  function expandSheet() {
    elSheet.style.height = "";
    elSheet.classList.add("is-full");
    sheetState = "full";
    syncMapChrome();
  }

  function collapseSheet() {
    elSheet.style.height = "";
    elSheet.classList.remove("is-full");
    sheetState = "peek";
    syncMapChrome();
  }

  function closeSheet() {
    elSheet.hidden = true;
    elSheet.setAttribute("aria-hidden", "true");
    elSheet.style.height = "";
    elSheet.classList.remove("is-full");
    sheetState = "closed";
    syncMapChrome();
    clearSelection();
  }

  window.addEventListener("resize", syncMapChrome);
  window.addEventListener("orientationchange", syncMapChrome);

  function sheetHeight() {
    return elSheet.hidden ? 0 : elSheet.getBoundingClientRect().height;
  }

  elSheetClose.addEventListener("click", closeSheet);

  elSheetGrip.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      sheetState === "full" ? collapseSheet() : expandSheet();
    }
  });

  // Drag the grip to resize the sheet; drag it far enough down to dismiss.
  let drag = null;

  elSheetGrip.addEventListener("pointerdown", (e) => {
    if (!isPhoneLayout()) return;
    drag = { startY: e.clientY, startH: elSheet.getBoundingClientRect().height, moved: false };
    elSheet.classList.add("is-dragging");
    elSheetGrip.setPointerCapture(e.pointerId);
  });

  elSheetGrip.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dy) > 3) drag.moved = true;
    const max = window.innerHeight * 0.9;
    elSheet.style.height = `${Math.max(80, Math.min(max, drag.startH - dy))}px`;
    syncMapChrome();
  });

  function endDrag(e) {
    if (!drag) return;
    const dy = e.clientY - drag.startY;
    elSheet.classList.remove("is-dragging");
    elSheet.style.height = "";

    if (!drag.moved) {
      sheetState === "full" ? collapseSheet() : expandSheet();
    } else if (dy > 110) {
      closeSheet();
    } else if (dy < -50) {
      expandSheet();
    } else {
      collapseSheet();
    }
    drag = null;
  }

  elSheetGrip.addEventListener("pointerup", endDrag);
  elSheetGrip.addEventListener("pointercancel", endDrag);

  // ------------------------------------------------------------ hint pill

  const HINT_KEY = "tcplat.hintDismissed";

  function maybeShowHint() {
    let dismissed = false;
    try {
      dismissed = localStorage.getItem(HINT_KEY) === "1";
    } catch {
      /* storage may be unavailable in private mode; showing the hint is fine */
    }
    if (!dismissed) elHint.hidden = false;
  }

  function dismissHint() {
    elHint.hidden = true;
    try {
      localStorage.setItem(HINT_KEY, "1");
    } catch {
      /* non-fatal */
    }
  }

  elHintDismiss.addEventListener("click", dismissHint);

  // ------------------------------------------------------- property detail

  function setPropertyInfo(props) {
    const street = props?.propstreetcombined ?? props?.address ?? "Unknown address";
    // Owner names are deliberately never included in the geometry feed served
    // by /api/geojson (bulk-downloadable), only in the one-parcel-at-a-time
    // /parcel/:slug page, which itself gates on OWNER_NAMES_ENABLED.
    const owner = props?.ownername1 ?? "Suppressed";
    const assessed = Number(props?.adjass_3 ?? props?.assessed_value ?? 0);
    const rawAcres = props?.land_netAcres ?? props?.acreage;
    const acresNum = Number(rawAcres);
    // Assessor records carry five decimal places; two is all anyone reads.
    const lotAcres = Number.isFinite(acresNum) && rawAcres !== "" && rawAcres != null
      ? `${fmtAcres.format(acresNum)} acres`
      : "Unknown";
    const yearBuilt = props?.year_built ?? "NA";
    const pin = props?.PIN ?? props?.parcel_id ?? "";

    const fact = (label, value) =>
      `<div class="fact"><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(String(value))}</dd></div>`;

    elProperty.innerHTML = [
      `<h3>${escapeHtml(street)}</h3>`,
      '<dl class="facts">',
      fact("Assessed value", fmtMoney.format(Number.isFinite(assessed) ? assessed : 0)),
      fact("Year built", yearBuilt),
      fact("Lot area", lotAcres),
      fact("Owner", owner),
      pin ? fact("Parcel", pin) : "",
      "</dl>",
    ].join("");
  }

  function renderSales(records) {
    const list = Array.isArray(records) ? records : [];
    elTbody.innerHTML = "";

    const rows = list
      .map((r) => {
        const date = parseLegacyDate(r?.DateOfSale ?? r?.sale_date);
        return {
          date,
          sort: isValidDate(date) ? date.getTime() : -Infinity,
          price: Number(r?.saleprice ?? r?.price ?? 0),
          buyer: String(r?.grantee ?? r?.buyer ?? "").trim(),
          seller: String(r?.grantor ?? r?.seller ?? "").trim(),
          terms: String(r?.terms ?? r?.instrument ?? "").trim(),
          raw: r,
        };
      })
      // Newest first: a property record is read most-recent-transaction-down.
      .sort((a, b) => b.sort - a.sort);

    for (const row of rows) {
      const dateLabel = isValidDate(row.date)
        ? fmtDate.format(row.date)
        : String(row.raw?.sale_date ?? row.raw?.DateOfSale ?? "Date unknown");
      const priceLabel = fmtMoney.format(Number.isFinite(row.price) ? row.price : 0);

      // The headline cell is the narrow-screen presentation of the date and
      // price columns; CSS shows one or the other, never both.
      const tr = document.createElement("tr");
      tr.innerHTML = [
        `<td class="sale-headline">${escapeHtml(dateLabel)} · ${escapeHtml(priceLabel)}</td>`,
        `<td class="sale-date" data-label="Date">${escapeHtml(dateLabel)}</td>`,
        `<td class="sale-price" data-label="Price">${escapeHtml(priceLabel)}</td>`,
        `<td data-label="Buyer">${escapeHtml(row.buyer || "—")}</td>`,
        `<td data-label="Seller">${escapeHtml(row.seller || "—")}</td>`,
        `<td data-label="Terms">${escapeHtml(row.terms || "—")}</td>`,
      ].join("");
      elTbody.appendChild(tr);
    }

    elSalesHistory.textContent = list.length
      ? `${list.length} public sale record${list.length === 1 ? "" : "s"} on file.`
      : "No public sale records on file for this parcel.";
  }

  let salesRequestToken = 0;

  async function loadSales(pin) {
    const token = ++salesRequestToken;
    const pnum = normalizePin(pin);
    if (!pnum) {
      renderSales([]);
      return;
    }
    elSalesHistory.textContent = "Loading sales history…";
    elTbody.innerHTML = "";
    try {
      const response = await fetch(`/api/sales/${encodeURIComponent(pnum)}`, {
        headers: { accept: "application/json" },
      });
      if (!response.ok) throw new Error(`Sales API returned ${response.status}`);
      const data = await response.json();
      if (token !== salesRequestToken) return; // a newer parcel was selected
      renderSales(data.records);
    } catch (err) {
      console.error(err);
      if (token !== salesRequestToken) return;
      renderSales([]);
      elSalesHistory.textContent = "Sales history failed to load.";
    }
  }

  // ------------------------------------------------------------ styling

  function quantizeOpacity(value) {
    const v = Number(value);
    if (!Number.isFinite(v)) return 0.1;
    const min = 1;
    const max = 100000;
    const t = Math.max(0, Math.min(1, (v - min) / (max - min)));
    const idx = Math.max(0, Math.min(4, Math.floor(t * 5)));
    return [0.1, 0.4, 0.6, 0.9, 1][idx];
  }

  /*
   * Two vocabularies reach this code. The county feed behind /api/geojson uses
   * plain names ("Residential", "Agricultural"); the older bundled extract uses
   * Michigan assessing class codes ("401 RESIDENTIAL IMPROVED", "703 CITY
   * COUNTY EXMPT"), where the leading digit is the class. Match the code first
   * because it is unambiguous, then fall back to keywords.
   *
   * The previous list had Public, Churches and Vacant categories that no
   * parcel in the live feed can match, so three of the six filters did nothing.
   */
  const CLASS_DEFS = [
    { key: "agricultural", code: "1", color: "#4daf4a", words: ["AGRICULT"] },
    { key: "commercial", code: "2", color: "#e41a1c", words: ["COMMERCIAL"] },
    { key: "industrial", code: "3", color: "#984ea3", words: ["INDUSTRIAL"] },
    { key: "residential", code: "4", color: "#377eb8", words: ["RESIDENTIAL"] },
    {
      key: "exempt",
      code: "7",
      color: "#ff7f00",
      words: [
        "EXEMPT",
        "EXMPT",
        "RELIGIOUS",
        "CHURCH",
        "SCHOOL",
        "CITY",
        "COUNTY",
        "NONPROFIT",
        "FEE IN LIEU",
      ],
    },
  ];

  const CLASS_COLORS = Object.fromEntries(
    CLASS_DEFS.map((d) => [d.key, d.color]).concat([["other", "#9aa3ad"]])
  );

  function classKey(props) {
    const raw = String(props?.classdesc ?? "").trim();
    if (!raw) return "other";

    const code = /^(\d)\d{2}\b/.exec(raw);
    if (code) {
      const def = CLASS_DEFS.find((d) => d.code === code[1]);
      return def ? def.key : "other";
    }

    const upper = raw.toUpperCase();
    for (const def of CLASS_DEFS) {
      if (def.words.some((w) => upper.includes(w))) return def.key;
    }
    return "other";
  }

  const hiddenClasses = new Set();

  function styleFor(rec) {
    if (hiddenClasses.has(rec.klass)) {
      return { stroke: false, fill: false, opacity: 0, fillOpacity: 0 };
    }
    if (rec === selected) {
      return {
        stroke: true,
        color: "#ffffff",
        weight: 2.5,
        opacity: 1,
        fill: true,
        fillColor: CLASS_COLORS[rec.klass],
        fillOpacity: 0.95,
      };
    }
    return {
      stroke: true,
      color: "rgba(255,255,255,1)",
      weight: 0.5,
      opacity: 1,
      fill: true,
      fillColor: CLASS_COLORS[rec.klass],
      fillOpacity: quantizeOpacity(rec.assessed),
    };
  }

  function restyle(rec) {
    rec.layer.setStyle(styleFor(rec));
  }

  // --------------------------------------------------------------- the map

  const map = L.map("map", {
    center: DOWNTOWN,
    zoom: DEFAULT_ZOOM,
    minZoom: 12,
    maxZoom: 19,
    zoomControl: false,
    // Canvas keeps thousands of parcels off the DOM; SVG melted mobile CPUs.
    preferCanvas: true,
    tap: true,
  });

  L.control.zoom({ position: "bottomright" }).addTo(map);

  // The previous Stamen Toner endpoint was retired and now answers 503, which
  // left the map with no basemap at all. CARTO Positron is the closest
  // no-API-key equivalent.
  // This build of Leaflet has no {r} placeholder, so pick the density up front.
  const tileSuffix = (window.devicePixelRatio || 1) > 1.5 ? "@2x" : "";

  L.tileLayer(
    `https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}${tileSuffix}.png`,
    {
      subdomains: "abcd",
      maxZoom: 20,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
    }
  ).addTo(map);

  /** @type {Array<{layer:any, props:object, klass:string, assessed:number, bounds:any, label:string, pin:string, haystack:string}>} */
  const records = [];
  let parcelsLayer = null;
  let selected = null;

  function clearSelection() {
    if (!selected) return;
    const previous = selected;
    selected = null;
    restyle(previous);
  }

  function selectRecord(rec, { reveal = false } = {}) {
    if (!rec || hiddenClasses.has(rec.klass)) return;
    const previous = selected;
    selected = rec;
    if (previous && previous !== rec) restyle(previous);
    restyle(rec);

    dismissHint();
    setPropertyInfo(rec.props);
    renderSales([]);
    elSheetBody.scrollTop = 0;
    openSheet();
    loadSales(rec.pin);
    if (reveal) revealRecord(rec);
  }

  /* Keep the selected parcel in the strip of map the sheet does not cover. */
  function revealRecord(rec) {
    const target = rec.bounds.getCenter();
    map.setView(target, Math.max(map.getZoom(), 17), { animate: false });
    if (isPhoneLayout()) {
      // requestAnimationFrame so the sheet has laid out and reports a height.
      requestAnimationFrame(() => map.panBy([0, sheetHeight() / 2], { animate: false }));
    }
  }

  // Leaflet fires the layer's click first, then the map's; this flag stops the
  // near-miss fallback from second-guessing a direct hit.
  let directHitAt = 0;

  function attachFeature(feature, layer) {
    const props = feature?.properties ?? {};
    const rec = {
      layer,
      props,
      klass: classKey(props),
      assessed: Number(props?.adjass_3 ?? props?.assessed_value ?? 0),
      bounds: layer.getBounds ? layer.getBounds() : null,
      label: String(props?.propstreetcombined ?? props?.address ?? "").trim(),
      pin: String(props?.PIN ?? props?.parcel_id ?? "").trim(),
      haystack: "",
    };
    rec.haystack = `${rec.label} ${rec.pin}`.toLowerCase();
    records.push(rec);

    layer.on("click", () => {
      if (hiddenClasses.has(rec.klass)) return;
      directHitAt = Date.now();
      selectRecord(rec);
    });

    if (canHover) {
      layer.on("mouseover", () => {
        if (rec === selected || hiddenClasses.has(rec.klass)) return;
        layer.setStyle({ color: "#e41a1c", weight: 1.5 });
      });
      layer.on("mouseout", () => {
        if (rec === selected) return;
        restyle(rec);
      });
    }
  }

  /*
   * At the zooms people actually browse at, most parcels are only a few pixels
   * across, so an exact hit test makes the map feel broken on touch. If a tap
   * lands on no parcel, take the nearest one within a finger's width.
   */
  function nearestRecord(latlng) {
    const origin = map.latLngToContainerPoint(latlng);
    const offset = map.containerPointToLatLng([
      origin.x + TAP_TOLERANCE_PX,
      origin.y + TAP_TOLERANCE_PX,
    ]);
    const dLat = Math.abs(offset.lat - latlng.lat);
    const dLng = Math.abs(offset.lng - latlng.lng);

    let best = null;
    let bestScore = Infinity;

    for (const rec of records) {
      if (!rec.bounds || hiddenClasses.has(rec.klass)) continue;
      const south = rec.bounds.getSouth();
      const north = rec.bounds.getNorth();
      const west = rec.bounds.getWest();
      const east = rec.bounds.getEast();
      if (latlng.lat < south - dLat || latlng.lat > north + dLat) continue;
      if (latlng.lng < west - dLng || latlng.lng > east + dLng) continue;

      // Distance from the tap to the parcel's bounding box, normalised so lat
      // and lng contribute on the same pixel scale.
      const ky = Math.max(south - latlng.lat, latlng.lat - north, 0) / dLat;
      const kx = Math.max(west - latlng.lng, latlng.lng - east, 0) / dLng;
      const score = kx * kx + ky * ky;
      if (score < bestScore) {
        bestScore = score;
        best = rec;
      }
    }
    return best;
  }

  map.on("click", (e) => {
    if (Date.now() - directHitAt < 60) return;
    const rec = nearestRecord(e.latlng);
    if (rec) selectRecord(rec);
  });

  map.on("keydown", (e) => {
    if (e.originalEvent?.key === "Escape") closeSheet();
  });

  // ------------------------------------------------------------- filtering

  function applyFilters() {
    for (const rec of records) restyle(rec);
    if (selected && hiddenClasses.has(selected.klass)) closeSheet();
    renderSearchResults(elSearch.value);
  }

  elLegendPanel.addEventListener("click", (e) => {
    const button = e.target.closest(".legend-item");
    if (!button) return;
    const klass = button.dataset.class;
    const pressed = button.getAttribute("aria-pressed") === "true";
    button.setAttribute("aria-pressed", String(!pressed));
    if (pressed) hiddenClasses.add(klass);
    else hiddenClasses.delete(klass);
    applyFilters();
  });

  /*
   * Hide categories the dataset cannot produce. Which classes exist depends on
   * the county export in use, and hard-coding them is what previously left
   * Public, Churches and Vacant in the legend filtering nothing at all.
   */
  function applyLegendVocabulary(classdescValues) {
    if (!Array.isArray(classdescValues) || !classdescValues.length) return;
    const present = new Set(classdescValues.map((value) => classKey({ classdesc: value })));
    // Parcels with no class at all fall in "other", and the manifest only
    // lists non-empty values, so keep that bucket whenever anything is unclassed.
    present.add("other");

    for (const button of elLegendPanel.querySelectorAll(".legend-item")) {
      const usable = present.has(button.dataset.class);
      button.hidden = !usable;
      if (!usable) hiddenClasses.delete(button.dataset.class);
    }
  }

  elLegendToggle.addEventListener("click", () => {
    const open = elLegendToggle.getAttribute("aria-expanded") === "true";
    elLegendToggle.setAttribute("aria-expanded", String(!open));
    elLegendPanel.hidden = open;
  });

  // ---------------------------------------------------------------- search

  let activeResult = -1;
  let currentResults = [];

  /*
   * With viewport tiling, only the parcels on screen are loaded, so search
   * cannot work off the rendered features alone. A compact index of every
   * parcel (id, address, centroid) is fetched once, on first interaction with
   * the field, rather than up front — it is dead weight for anyone who never
   * searches. Where it is unavailable, search degrades to whatever is loaded.
   */
  let searchIndex = null;
  let searchIndexState = "idle"; // idle | loading | ready | unavailable

  async function ensureSearchIndex() {
    if (searchIndexState !== "idle") return;
    searchIndexState = "loading";
    try {
      const response = await fetch("/api/search-index");
      if (!response.ok) throw new Error(`search index returned ${response.status}`);
      const data = await response.json();
      if (!Array.isArray(data?.parcels)) throw new Error("malformed search index");
      searchIndex = data;
      searchIndexState = "ready";
      if (elSearch.value.trim().length >= 2) renderSearchResults(elSearch.value);
    } catch (err) {
      console.info("Search index unavailable, searching loaded parcels only:", err.message);
      searchIndexState = "unavailable";
    }
  }

  function searchTheIndex(q) {
    const prefix = searchIndex.idPrefix ?? "";
    const out = [];
    for (const row of searchIndex.parcels) {
      const [id, address, lat, lng] = row;
      if (!`${address} ${id}`.toLowerCase().includes(q)) continue;
      out.push({
        label: address,
        pin: `${prefix}${id}`,
        latlng: [lat, lng],
      });
      if (out.length >= MAX_RESULTS) break;
    }
    return out;
  }

  function searchLoadedRecords(q) {
    const out = [];
    for (const rec of records) {
      if (hiddenClasses.has(rec.klass)) continue;
      if (!rec.haystack.includes(q)) continue;
      out.push({ label: rec.label, pin: rec.pin, rec });
      if (out.length >= MAX_RESULTS) break;
    }
    return out;
  }

  function renderSearchResults(query) {
    const q = String(query ?? "").trim().toLowerCase();
    activeResult = -1;

    if (q.length < 2) {
      currentResults = [];
      elSearchResults.hidden = true;
      elSearch.setAttribute("aria-expanded", "false");
      return;
    }

    currentResults =
      searchIndexState === "ready" ? searchTheIndex(q) : searchLoadedRecords(q);

    if (!currentResults.length) {
      elSearchResults.innerHTML =
        searchIndexState === "loading"
          ? '<li class="result-empty">Searching…</li>'
          : '<li class="result-empty">No matching parcels.</li>';
    } else {
      elSearchResults.innerHTML = currentResults
        .map(
          (hit, i) =>
            `<li role="option" aria-selected="false"><button type="button" data-index="${i}">${escapeHtml(
              hit.label || "Address unknown"
            )}<span class="result-sub">${escapeHtml(hit.pin || "")}</span></button></li>`
        )
        .join("");
    }

    elSearchResults.hidden = false;
    elSearch.setAttribute("aria-expanded", "true");
  }

  function closeSearchResults() {
    elSearchResults.hidden = true;
    elSearch.setAttribute("aria-expanded", "false");
    activeResult = -1;
  }

  function highlightResult(index) {
    const options = [...elSearchResults.querySelectorAll("[role=option]")];
    if (!options.length) return;
    activeResult = (index + options.length) % options.length;
    options.forEach((li, i) => {
      const on = i === activeResult;
      li.setAttribute("aria-selected", String(on));
      li.querySelector("button")?.setAttribute("aria-selected", String(on));
      if (on) li.scrollIntoView({ block: "nearest" });
    });
  }

  function findRecordByPin(pin) {
    const wanted = normalizePin(pin);
    return records.find((rec) => normalizePin(rec.pin) === wanted) ?? null;
  }

  function waitForRecord(pin, timeoutMs = 8000) {
    const deadline = Date.now() + timeoutMs;
    return new Promise((resolve) => {
      const poll = () => {
        const rec = findRecordByPin(pin);
        if (rec) return resolve(rec);
        if (Date.now() > deadline) return resolve(null);
        setTimeout(poll, 150);
      };
      poll();
    });
  }

  async function chooseResult(index) {
    const hit = currentResults[index];
    if (!hit) return;
    elSearch.value = hit.label || hit.pin;
    elSearchClear.hidden = false;
    closeSearchResults();
    elSearch.blur();

    if (hit.rec) {
      selectRecord(hit.rec, { reveal: true });
      return;
    }

    // An index hit is not loaded yet: move there, wait for the tile covering
    // it to arrive, then select the parcel. Polling rather than awaiting one
    // refresh, because the map's own moveend kicks off a concurrent load and
    // whichever call claims the tile is the one that finishes it.
    map.setView(hit.latlng, Math.max(map.getZoom(), 18), { animate: false });
    refreshTiles();
    const rec = await waitForRecord(hit.pin);
    if (rec) selectRecord(rec, { reveal: true });
  }

  let searchTimer = null;
  elSearch.addEventListener("focus", ensureSearchIndex, { once: true });
  elSearch.addEventListener("input", () => {
    elSearchClear.hidden = !elSearch.value;
    ensureSearchIndex();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => renderSearchResults(elSearch.value), 120);
  });

  elSearch.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      highlightResult(activeResult + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      highlightResult(activeResult - 1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      chooseResult(activeResult >= 0 ? activeResult : 0);
    } else if (e.key === "Escape") {
      closeSearchResults();
    }
  });

  elSearchResults.addEventListener("click", (e) => {
    const button = e.target.closest("button[data-index]");
    if (button) chooseResult(Number(button.dataset.index));
  });

  elSearchClear.addEventListener("click", () => {
    elSearch.value = "";
    elSearchClear.hidden = true;
    closeSearchResults();
    elSearch.focus();
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".search") && !e.target.closest(".search-results")) {
      closeSearchResults();
    }
  });

  // -------------------------------------------------------- geometry load

  const geoJsonFactory = L.geoJSON || L.geoJson;

  /*
   * Loading strategy
   * ----------------
   * The county is ~56k parcels / 3.6 MB gzipped as one file, which every
   * visitor used to download in full before the map became usable. Instead the
   * geometry is cut into z14 tiles and only the ones the viewport covers are
   * fetched (median 27 KB each).
   *
   * If the tile manifest is missing — a deployment whose R2 bucket has not had
   * tiles uploaded yet — this falls back to the single whole-county file, so
   * the map still works, just slowly.
   */
  const TILE_ZOOM = 14;
  /* Below this the viewport spans too many tiles to be worth loading. */
  const MIN_PARCEL_ZOOM = 14;
  const TILE_CONCURRENCY = 6;

  let loadMode = null; // "tiles" | "whole"
  let availableTiles = null; // Set of "x/y" present in the manifest
  const tileState = new Map(); // "x/y" -> "loading" | "loaded" | "error"
  const seenParcelIds = new Set();

  function lonToTileX(lon, z) {
    return Math.floor(((lon + 180) / 360) * 2 ** z);
  }

  function latToTileY(lat, z) {
    const rad = (lat * Math.PI) / 180;
    const y = (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
    return Math.floor(y * 2 ** z);
  }

  function tileToBounds(x, y, z) {
    const lng = (tx) => (tx / 2 ** z) * 360 - 180;
    const lat = (ty) => {
      const n = Math.PI - (2 * Math.PI * ty) / 2 ** z;
      return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
    };
    return L.latLngBounds([lat(y + 1), lng(x)], [lat(y), lng(x + 1)]);
  }

  function ensureLayer() {
    if (!parcelsLayer) {
      parcelsLayer = geoJsonFactory([], {
        style: (feature) => ({
          color: "rgba(255,255,255,1)",
          weight: 0.5,
          fillColor: CLASS_COLORS[classKey(feature?.properties ?? {})],
          fillOpacity: quantizeOpacity(
            feature?.properties?.adjass_3 ?? feature?.properties?.assessed_value
          ),
        }),
        onEachFeature: attachFeature,
      }).addTo(map);
    }
    return parcelsLayer;
  }

  /** Add features, skipping parcels already present from a neighbouring tile. */
  function addFeatures(features) {
    const fresh = [];
    for (const feature of features ?? []) {
      const props = feature?.properties ?? {};
      const id = String(props.parcel_id ?? props.PIN ?? "").trim();
      if (id) {
        if (seenParcelIds.has(id)) continue;
        seenParcelIds.add(id);
      }
      fresh.push(feature);
    }
    if (fresh.length) ensureLayer().addData({ type: "FeatureCollection", features: fresh });
    return fresh.length;
  }

  function viewportTileKeys() {
    const bounds = map.getBounds();
    const x0 = lonToTileX(bounds.getWest(), TILE_ZOOM);
    const x1 = lonToTileX(bounds.getEast(), TILE_ZOOM);
    const y0 = latToTileY(bounds.getNorth(), TILE_ZOOM);
    const y1 = latToTileY(bounds.getSouth(), TILE_ZOOM);

    const keys = [];
    for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) {
      for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) {
        const key = `${x}/${y}`;
        if (availableTiles && !availableTiles.has(key)) continue;
        keys.push(key);
      }
    }
    return keys;
  }

  async function loadTile(key) {
    tileState.set(key, "loading");
    try {
      const response = await fetch(`/api/tiles/${TILE_ZOOM}/${key}`);
      if (!response.ok) throw new Error(`tile ${key} returned ${response.status}`);
      const geojson = await response.json();
      addFeatures(geojson?.features);
      tileState.set(key, "loaded");
    } catch (err) {
      console.error(err);
      tileState.set(key, "error");
      throw err;
    }
  }

  let refreshToken = 0;

  async function refreshTiles() {
    if (loadMode !== "tiles") return;

    if (map.getZoom() < MIN_PARCEL_ZOOM) {
      showStatus("Zoom in to load parcels");
      return;
    }

    const pending = viewportTileKeys().filter((k) => {
      const state = tileState.get(k);
      return state !== "loading" && state !== "loaded";
    });
    if (!pending.length) {
      hideStatus();
      return;
    }

    const token = ++refreshToken;
    showStatus("Loading parcels…");

    const queue = [...pending];
    let failed = 0;
    const workers = Array.from({ length: Math.min(TILE_CONCURRENCY, queue.length) }, async () => {
      while (queue.length) {
        const key = queue.shift();
        try {
          await loadTile(key);
        } catch {
          failed += 1;
        }
      }
    });
    await Promise.all(workers);

    if (token !== refreshToken) return; // a later refresh is in charge of the UI
    if (failed && failed === pending.length) {
      showStatus("Couldn’t load parcels.", { error: true, retry: true });
    } else {
      hideStatus();
      maybeShowHint();
    }
  }

  function loadWholeCounty() {
    showStatus("Loading parcels…");
    // Immutable between syncs, so let the HTTP cache do its job — the old
    // cache:"no-store" forced a full refetch on every single visit.
    return fetch("/api/geojson")
      .then((r) => {
        if (!r.ok) throw new Error(`Failed to load parcel geometry: ${r.status}`);
        return r.json();
      })
      .then((geojson) => {
        addFeatures(geojson?.features);
        constrainToData(parcelsLayer?.getBounds?.());
        hideStatus();
        maybeShowHint();
      })
      .catch((err) => {
        console.error(err);
        showStatus("Couldn’t load parcels.", { error: true, retry: true });
      });
  }

  function constrainToData(bounds) {
    if (!bounds?.isValid?.()) return;
    const padded = bounds.pad(0.15);
    map.setMaxBounds(padded);
    if (!padded.contains(DOWNTOWN)) map.fitBounds(bounds, { maxZoom: 16 });
  }

  function boundsFromManifest(keys) {
    let bounds = null;
    for (const key of keys) {
      const [x, y] = key.split("/").map(Number);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const b = tileToBounds(x, y, TILE_ZOOM);
      bounds = bounds ? bounds.extend(b) : L.latLngBounds(b.getSouthWest(), b.getNorthEast());
    }
    return bounds;
  }

  async function loadGeometry() {
    if (typeof geoJsonFactory !== "function") {
      showStatus("Map library failed to load.", { error: true });
      return;
    }

    if (loadMode === null) {
      showStatus("Loading parcels…");
      try {
        const response = await fetch("/api/tiles/manifest");
        if (!response.ok) throw new Error(`manifest returned ${response.status}`);
        const manifest = await response.json();
        const keys = Array.isArray(manifest?.tiles) ? manifest.tiles : [];
        if (!keys.length) throw new Error("manifest listed no tiles");
        availableTiles = new Set(keys);
        loadMode = "tiles";
        constrainToData(boundsFromManifest(keys));
        applyLegendVocabulary(manifest?.classes);
      } catch (err) {
        // Not an error worth surfacing: an older deployment simply has no
        // tiles in R2 yet, and the whole-county file still works.
        console.info("Parcel tiles unavailable, using whole-county file:", err.message);
        loadMode = "whole";
      }
    }

    if (loadMode === "tiles") await refreshTiles();
    else await loadWholeCounty();
  }

  map.on("moveend zoomend", () => {
    refreshTiles();
  });

  elStatusRetry.addEventListener("click", () => {
    for (const [key, state] of tileState) {
      if (state === "error") tileState.delete(key);
    }
    loadGeometry();
  });

  loadGeometry();

  // Debug handle — handy from the console and from the mobile UX test script.
  window.tcplat = { map, records, selectRecord, nearestRecord, get selected() { return selected; } };
})();
