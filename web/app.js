/* Alarrab CodeVision AI — Arabic RTL frontend + 2D drawing generator.
 * Vanilla JS, no build step. Served by app/api/routes_ui.py at /ui.
 *
 * Two parts:
 *   1. UI shell: tabs, project form, review, permit, assistant, sources.
 *   2. Drawing engine (DRAW.*): generates seven schematic CAD sheets as inline SVG
 *      from the project record. Fully client-side and deterministic.
 *
 * The compliance checks in CHECKS mirror data/rules_seed.json. They are DRAFT
 * values, not official Saudi Building Code requirements. When /v1/assess is
 * reachable and authenticated, prefer the server result — see loadServerAssessment().
 */
"use strict";

var API_BASE = "";

/* ============================ state ============================ */

var S = {
  tab: "project",
  lang: "ar",
  sheet: "site",
  docs: {},
  p: {
    project_name: "فيلا سكنية - حي النرجس",
    city: "الرياض",
    office: "مكتب بصير الهندسي",
    land_use: "residential",
    building_type: "villa",
    plot_w: 20,
    plot_d: 25,
    sb_f: 3,
    sb_s: 2,
    sb_r: 2.5,
    floors: 2,
    floor_h: 3.2,
    units: 1,
    parking: 2
  }
};

var INK = "#14201c", THIN = "#7b8a84", RED = "#b3372f", AMBER = "#a8790f", PASS = "#1e7d4f";
var MONO = "'IBM Plex Mono', monospace", SANS = "'IBM Plex Sans Arabic', sans-serif";

function t(ar, en) { return S.lang === "ar" ? ar : en; }
function num(v) { var x = Number(v); return isFinite(x) ? x : 0; }
function fmt(v, d) { return Number(v).toFixed(d === undefined ? 1 : d); }
function f2(v) { return Math.round(v * 100) / 100; }
function esc(v) {
  return String(v == null ? "" : v)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/* ============================ geometry ============================ */

function geom() {
  var p = S.p;
  var pw = Math.max(6, num(p.plot_w)), pd = Math.max(6, num(p.plot_d));
  var sbF = Math.max(0, num(p.sb_f)), sbS = Math.max(0, num(p.sb_s)), sbR = Math.max(0, num(p.sb_r));
  var plotArea = pw * pd;
  var bw = Math.max(2, pw - 2 * sbS), bd = Math.max(2, pd - sbF - sbR);
  var floors = Math.max(1, Math.round(num(p.floors)) || 1);
  var fh = Math.max(2.4, num(p.floor_h) || 3.2);
  var footprint = bw * bd;
  return {
    pw: pw, pd: pd, sbF: sbF, sbS: sbS, sbR: sbR, plotArea: plotArea,
    bw: bw, bd: bd, floors: floors, fh: fh, footprint: footprint,
    coverage: footprint / plotArea, gfa: footprint * floors, far: (footprint * floors) / plotArea,
    height: floors * fh + 1.0,
    units: Math.max(1, Math.round(num(p.units)) || 1),
    parking: Math.round(num(p.parking))
  };
}

/* ============================ draft rule checks ============================ */

function checks() {
  var g = geom(), p = S.p, r = [];
  function mk(code, ar, en, cat, sev, status, detail) {
    return { code: code, ar: ar, en: en, cat: cat, sev: sev, status: status, detail: detail };
  }
  r.push(mk("PRELIM-SETBACK-FRONT", "الارتداد الأمامي لا يقل عن ٣٫٠ م", "Front setback ≥ 3.0 m", "setbacks", "high",
    g.sbF >= 3 ? "pass" : "fail", "setback_front_m=" + fmt(g.sbF) + " (draft: >= 3.0 m)"));
  r.push(mk("PRELIM-SETBACK-SIDE", "الارتداد الجانبي لا يقل عن ٢٫٠ م", "Side setback ≥ 2.0 m", "setbacks", "high",
    g.sbS >= 2 ? "pass" : "fail", "setback_side_m=" + fmt(g.sbS) + " (draft: >= 2.0 m)"));
  r.push(mk("PRELIM-SETBACK-REAR", "الارتداد الخلفي لا يقل عن ٢٫٠ م", "Rear setback ≥ 2.0 m", "setbacks", "medium",
    g.sbR >= 2 ? "pass" : "fail", "setback_rear_m=" + fmt(g.sbR) + " (draft: >= 2.0 m)"));
  r.push(mk("PRELIM-COVERAGE-RATIO", "نسبة التغطية لا تتجاوز ٠٫٦٠", "Coverage ratio ≤ 0.60", "massing", "high",
    g.coverage <= 0.6 ? "pass" : "fail", "coverage_ratio=" + fmt(g.coverage, 2) + " (draft: <= 0.60)"));
  r.push(mk("PRELIM-MAX-FLOORS", "عدد الأدوار لا يتجاوز ٤", "Floor count ≤ 4", "massing", "high",
    g.floors <= 4 ? "pass" : "fail", "floors=" + g.floors + " (draft: <= 4)"));
  r.push(mk("PRELIM-HEIGHT-LIMIT", "ارتفاع المبنى لا يتجاوز ١٨٫٠ م", "Building height ≤ 18.0 m", "massing", "medium",
    g.height <= 18 ? "pass" : "fail", "building_height_m=" + fmt(g.height) + " (draft: <= 18.0 m)"));
  r.push(mk("PRELIM-FAR-MAX", "معامل البناء لا يتجاوز ٢٫٠", "Floor area ratio ≤ 2.0", "massing", "medium",
    g.far <= 2 ? "pass" : "fail", "far=" + fmt(g.far, 2) + " (draft: <= 2.0)"));
  r.push(mk("PRELIM-PARKING-MIN", "موقف واحد على الأقل لكل وحدة", "≥ 1 parking space per unit", "parking", "medium",
    g.parking >= g.units ? "pass" : "fail", "parking/units=" + fmt(g.parking / g.units, 2) + " (draft: >= 1.0)"));
  r.push(mk("PRELIM-PLOT-AREA-MIN", "مساحة الأرض لا تقل عن ٢٠٠ م²", "Plot area ≥ 200 m²", "plot", "low",
    g.plotArea >= 200 ? "pass" : "fail", "plot_area_m2=" + fmt(g.plotArea, 0) + " (draft: >= 200)"));
  r.push(mk("PRELIM-LANDUSE-DECLARED", "تحديد استخدام الأرض", "Land use declared", "documentation", "high",
    p.land_use ? "pass" : "needs_review", "land_use='" + (p.land_use || "") + "'"));
  return r;
}

function score() {
  var w = { high: 3, medium: 2, low: 1 }, tot = 0, pass = 0;
  checks().forEach(function (c) {
    if (c.status === "needs_review") { return; }
    tot += w[c.sev];
    if (c.status === "pass") { pass += w[c.sev]; }
  });
  return tot ? Math.round(1000 * pass / tot) / 10 : 0;
}

/* ============================ space programs ============================ */

function A(ar, en, w) { return { ar: ar, en: en, w: w }; }

function program(level) {
  var bt = S.p.building_type;
  if (bt === "villa") {
    return level === "ground"
      ? [A("مجلس رجال", "Majlis", 22), A("مقلط", "Guest lounge", 10), A("صالة معيشة", "Living", 20),
         A("مطبخ", "Kitchen", 11), A("غرفة خادمة", "Maid", 7), A("دورة مياه", "WC", 4),
         A("درج", "Stair", 7), A("مستودع", "Store", 5)]
      : [A("غرفة نوم رئيسية", "Master bedroom", 20), A("حمام رئيسي", "Master bath", 6),
         A("غرفة نوم ٢", "Bedroom 2", 13), A("غرفة نوم ٣", "Bedroom 3", 12),
         A("صالة عائلية", "Family living", 18), A("حمام", "Bath", 5), A("درج", "Stair", 7), A("شرفة", "Balcony", 8)];
  }
  if (bt === "apartment") {
    return level === "ground"
      ? [A("مدخل ولوبي", "Entrance lobby", 20), A("درج ومصعد", "Stair + lift", 14),
         A("غرفة كهرباء", "Electrical", 6), A("غرفة حراسة", "Guard", 7),
         A("مواقف مغطاة", "Covered parking", 40), A("مستودع", "Store", 7)]
      : null;
  }
  if (bt === "commercial") {
    return level === "ground"
      ? [A("معرض تجاري ١", "Retail 1", 26), A("معرض تجاري ٢", "Retail 2", 24),
         A("معرض تجاري ٣", "Retail 3", 20), A("درج ومصعد", "Stair + lift", 10),
         A("دورات مياه", "Toilets", 9), A("مخزن", "Storage", 11)]
      : [A("مساحة مكتبية ١", "Office 1", 30), A("مساحة مكتبية ٢", "Office 2", 26),
         A("قاعة اجتماعات", "Meeting", 12), A("درج ومصعد", "Stair + lift", 10),
         A("دورات مياه", "Toilets", 9), A("مطبخ صغير", "Pantry", 6), A("مخزن", "Storage", 7)];
  }
  if (bt === "mixed") {
    return level === "ground"
      ? [A("معرض تجاري ١", "Retail 1", 28), A("معرض تجاري ٢", "Retail 2", 24),
         A("مدخل سكني", "Residential entry", 14), A("درج ومصعد", "Stair + lift", 12),
         A("دورات مياه", "Toilets", 8), A("مستودع", "Store", 14)]
      : null;
  }
  return level === "ground"
    ? [A("صالة إنتاج", "Production hall", 52), A("مستودع مواد", "Material store", 18),
       A("مكتب إداري", "Office", 12), A("غرفة كهرباء", "Electrical", 6),
       A("دورات مياه", "Toilets", 6), A("مصلى", "Prayer room", 6)]
    : [A("مستودع علوي", "Upper store", 60), A("مكاتب", "Offices", 22),
       A("درج", "Stair", 9), A("دورات مياه", "Toilets", 9)];
}

function unitsPerFloor() {
  var g = geom(), bt = S.p.building_type;
  if (bt === "apartment" || bt === "mixed") {
    return Math.max(1, Math.min(6, Math.ceil(g.units / Math.max(1, g.floors - 1))));
  }
  return 1;
}

function unitProgram(i) {
  var idx = S.lang === "ar" ? "شقة " + (i + 1) : "Apt " + (i + 1);
  return [A("صالة - " + idx, "Living - " + idx, 26), A("مطبخ", "Kitchen", 12),
    A("غرفة نوم ١", "Bedroom 1", 18), A("غرفة نوم ٢", "Bedroom 2", 15),
    A("حمام", "Bath", 7), A("مدخل", "Hall", 8)];
}

/* Slice-and-dice partition: splits a rectangle by target area weights,
 * always cutting across the longer axis so rooms stay roughly proportionate. */
function partition(items, x, y, w, h) {
  if (!items.length) { return []; }
  if (items.length === 1) {
    return [{ ar: items[0].ar, en: items[0].en, x: x, y: y, w: w, h: h }];
  }
  var total = items.reduce(function (s, i) { return s + i.w; }, 0);
  var run = 0, idx = 1, diff = Infinity;
  for (var k = 1; k < items.length; k++) {
    run += items[k - 1].w;
    var d = Math.abs(run - total / 2);
    if (d < diff) { diff = d; idx = k; }
  }
  var a = items.slice(0, idx), b = items.slice(idx);
  var fa = a.reduce(function (s, i) { return s + i.w; }, 0) / total;
  if (w >= h) {
    return partition(a, x, y, w * fa, h).concat(partition(b, x + w * fa, y, w * (1 - fa), h));
  }
  return partition(a, x, y, w, h * fa).concat(partition(b, x, y + h * fa, w, h * (1 - fa)));
}

/* ============================ SVG primitives ============================ */

var DRAW = {};

DRAW.ln = function (x1, y1, x2, y2, sw, dash, color) {
  return '<line x1="' + f2(x1) + '" y1="' + f2(y1) + '" x2="' + f2(x2) + '" y2="' + f2(y2) +
    '" stroke="' + (color || INK) + '" stroke-width="' + (sw || 0.9) + '"' +
    (dash ? ' stroke-dasharray="' + dash + '"' : "") + ' stroke-linecap="square"/>';
};

DRAW.rc = function (x, y, w, h, o) {
  o = o || {};
  return '<rect x="' + f2(x) + '" y="' + f2(y) + '" width="' + f2(Math.max(0, w)) + '" height="' + f2(Math.max(0, h)) +
    '" fill="' + (o.fill || "none") + '" stroke="' + (o.stroke === null ? "none" : (o.stroke || INK)) +
    '" stroke-width="' + (o.sw || 0.9) + '"' + (o.dash ? ' stroke-dasharray="' + o.dash + '"' : "") + "/>";
};

/* Arabic labels: unicode-bidi isolate keeps mixed Arabic/latin runs intact.
 * direction:rtl is only safe with middle/end anchors — with anchor "start" it
 * would anchor the string's right edge at x and run the text backwards. */
DRAW.tx = function (x, y, s, o) {
  o = o || {};
  var anchor = o.anchor || "start";
  // An Arabic label needs an RTL base direction, otherwise a name carrying an
  // embedded latin run ("بورسلين R11 مع عزل مائي") has its words ordered
  // left to right and reads backwards. RTL also flips where text-anchor
  // "start" puts the string, so swap the anchor to keep every call site's
  // x meaning the same edge it meant before.
  if (o.rtl) {
    if (anchor === "start") { anchor = "end"; }
    else if (anchor === "end") { anchor = "start"; }
  }
  return '<text x="' + f2(x) + '" y="' + f2(y) + '" font-size="' + (o.size || 9) +
    '" font-family="' + (o.mono === false ? SANS : MONO) + '" fill="' + (o.fill || INK) +
    '" text-anchor="' + anchor + '" font-weight="' + (o.weight || 400) + '"' +
    (o.rot ? ' transform="rotate(' + o.rot + " " + f2(x) + " " + f2(y) + ')"' : "") +
    (o.ls ? ' letter-spacing="' + o.ls + '"' : "") +
    // Arabic labels resolve their own base direction, so a name carrying an
    // embedded latin run ("بورسلين R11 مع عزل مائي") keeps its word order.
    // Everything else is pinned to LTR so numerals and units never reorder.
    (o.rtl ? ' direction="rtl" style="unicode-bidi:isolate"'
           : ' direction="ltr" style="unicode-bidi:isolate"') + ">" + esc(s) + "</text>";
};

DRAW.dimH = function (x1, x2, y, label, flag) {
  var c = flag ? RED : INK;
  return DRAW.ln(x1, y, x2, y, 0.6, null, c) +
    DRAW.ln(x1, y - 3.5, x1, y + 3.5, 0.8, null, c) +
    DRAW.ln(x2, y - 3.5, x2, y + 3.5, 0.8, null, c) +
    DRAW.tx((x1 + x2) / 2, y - 4, label, { size: 8.5, anchor: "middle", fill: c });
};

DRAW.dimV = function (y1, y2, x, label, flag) {
  var c = flag ? RED : INK;
  return DRAW.ln(x, y1, x, y2, 0.6, null, c) +
    DRAW.ln(x - 3.5, y1, x + 3.5, y1, 0.8, null, c) +
    DRAW.ln(x - 3.5, y2, x + 3.5, y2, 0.8, null, c) +
    DRAW.tx(x - 4, (y1 + y2) / 2, label, { size: 8.5, anchor: "middle", fill: c, rot: -90 });
};

/* ============================ sheet chrome ============================ */

var SHEETS = ["site", "ground", "typical", "interior", "interior2", "rcp", "rcp2", "intelev", "board", "iso", "iso2", "finishes", "elevation", "section", "parking", "roof"];

function sheetMeta(key) {
  var M = {
    site: [t("مخطط الموقع العام", "Site Plan"), "A-101"],
    ground: [t("مخطط الدور الأرضي", "Ground Floor Plan"), "A-102"],
    typical: S.p.building_type === "villa"
      ? [t("مخطط الدور الأول", "First Floor Plan"), "A-103"]
      : [t("مخطط الدور المتكرر", "Typical Floor Plan"), "A-103"],
    interior: [t("التصميم الداخلي والفرش — الأرضي", "Interior and Furniture — Ground"), "A-106"],
    interior2: [t("التصميم الداخلي والفرش — الأول", "Interior and Furniture — First"), "A-107"],
    rcp: [t("مخطط السقف المعكوس — الأرضي", "Reflected Ceiling Plan — Ground"), "A-111"],
    rcp2: [t("مخطط السقف المعكوس — الأول", "Reflected Ceiling Plan — First"), "A-112"],
    intelev: [t("الواجهات الداخلية", "Internal Elevations"), "A-113"],
    board: [t("لوحة الخامات والتشطيبات", "Material and Finish Board"), "A-114"],
    finishes: [t("جدول تشطيبات الغرف", "Room Finishes Schedule"), "A-108"],
    iso: [t("منظور مجسم — الدور الأرضي", "Axonometric — Ground Floor"), "A-109"],
    iso2: [t("منظور مجسم — الدور الأول", "Axonometric — First Floor"), "A-110"],
    elevation: [t("الواجهة الأمامية", "Front Elevation"), "A-201"],
    section: [t("مقطع رأسي أ-أ", "Section A-A"), "A-301"],
    parking: [t("مخطط المواقف", "Parking Layout"), "A-104"],
    roof: [t("مخطط السطح", "Roof Plan"), "A-105"]
  };
  return M[key] || M.site;
}

function contentSize(key, g) {
  if (key === "elevation" || key === "section") { return { w: g.bw + 8, h: g.height + 6 }; }
  if (key === "finishes" || key === "intelev" || key === "board") { return { w: 100, h: 70 }; }
  if (key === "iso" || key === "iso2") { return isoSize(g); }
  if (key === "ground" || key === "typical" || key === "interior" || key === "interior2" ||
      key === "rcp" || key === "rcp2") {
    var pd = planPad(g);
    return { w: g.bw + 2 * pd, h: g.bd + 2 * pd };
  }
  if (key === "roof") { return { w: g.bw + 8, h: g.bd + 8 }; }
  return { w: g.pw + 8, h: g.pd + 8 };
}

DRAW.northArrow = function (cx, cy) {
  return '<circle cx="' + cx + '" cy="' + cy + '" r="17" fill="none" stroke="' + THIN + '" stroke-width="0.6"/>' +
    '<path d="M' + cx + " " + (cy - 14) + " L" + (cx + 6) + " " + (cy + 10) + " L" + cx + " " + (cy + 4) +
    " L" + (cx - 6) + " " + (cy + 10) + ' Z" fill="' + INK + '"/>' +
    DRAW.tx(cx, cy + 30, "N", { size: 9, anchor: "middle", weight: 500 });
};

DRAW.scaleBar = function (x, y, den) {
  var out = "", seg = 26;
  for (var i = 0; i < 4; i++) {
    out += DRAW.rc(x + i * seg, y, seg, 6, { fill: i % 2 ? "#fff" : INK, sw: 0.6 });
  }
  return out + DRAW.tx(x, y + 18, "0", { size: 7.5, anchor: "middle" }) +
    DRAW.tx(x + 4 * seg, y + 18, "1:" + den, { size: 7.5, anchor: "middle" }) +
    DRAW.tx(x + 2 * seg, y - 5, t("مقياس الرسم", "SCALE"), { size: 7.5, anchor: "middle", fill: THIN });
};

DRAW.legend = function (key, x, y) {
  var sets = {
    site: [[t("حدود الأرض", "Plot boundary"), "solid"], [t("خط الارتداد", "Setback line"), "dash"], [t("بصمة المبنى", "Building footprint"), "fill"]],
    ground: [[t("جدار خارجي", "External wall"), "thick"], [t("قاطع داخلي", "Partition"), "solid"], [t("فتحة/باب", "Opening"), "dash"]],
    typical: [[t("جدار خارجي", "External wall"), "thick"], [t("قاطع داخلي", "Partition"), "solid"], [t("حد الوحدة", "Unit boundary"), "dash"]],
    interior: [[t("أثاث وتجهيزات", "Furniture and fixtures"), "fill"], [t("رقم الفرش", "Furniture tag"), "solid"], [t("سجادة", "Rug"), "dash"]],
    interior2: [[t("أثاث وتجهيزات", "Furniture and fixtures"), "fill"], [t("رقم الفرش", "Furniture tag"), "solid"], [t("سجادة", "Rug"), "dash"]],
    iso: [[t("جدران مخفّضة", "Cut-down walls"), "fill"], [t("أثاث مجسم", "Furniture solids"), "solid"]],
    iso2: [[t("جدران مخفّضة", "Cut-down walls"), "fill"], [t("أثاث مجسم", "Furniture solids"), "solid"]],
    elevation: [[t("خط الأرض", "Ground line"), "thick"], [t("فتحة نافذة", "Window"), "fill"], [t("خط منسوب", "Level line"), "dash"]],
    section: [[t("بلاطة خرسانية", "Concrete slab"), "fill"], [t("أساسات", "Foundation"), "thick"], [t("منسوب دور", "Floor level"), "dash"]],
    parking: [[t("موقف سيارة", "Parking bay"), "solid"], [t("مسار حركة", "Drive aisle"), "dash"], [t("بصمة المبنى", "Footprint"), "fill"]],
    roof: [[t("سطح", "Roof slab"), "solid"], [t("جدار الحماية", "Parapet"), "thick"], [t("ميل التصريف", "Drainage slope"), "dash"]]
  };
  var items = sets[key] || [];
  if (!items.length) { return ""; }
  var out = DRAW.tx(x, y - 8, t("مفتاح الرسم", "LEGEND"), { size: 8, fill: THIN, ls: "1px" });
  items.forEach(function (it, i) {
    var yy = y + i * 15;
    if (it[1] === "fill") { out += DRAW.rc(x, yy - 5, 20, 7, { fill: "#dfe4e1", sw: 0.6 }); }
    else if (it[1] === "thick") { out += DRAW.ln(x, yy - 2, x + 20, yy - 2, 2.4); }
    else if (it[1] === "dash") { out += DRAW.ln(x, yy - 2, x + 20, yy - 2, 0.8, "4 3"); }
    else { out += DRAW.ln(x, yy - 2, x + 20, yy - 2, 0.9); }
    out += DRAW.tx(x + 26, yy, it[0], { size: 8, mono: false, rtl: true });
  });
  return out;
};

DRAW.titleBlock = function (W, H, TB, meta, den) {
  var y = H - TB - 18, p = S.p;
  var rows = [
    [t("المشروع", "PROJECT"), p.project_name || "—"],
    [t("المدينة", "CITY"), p.city || "—"],
    [t("المكتب الهندسي", "OFFICE"), p.office || "—"],
    [t("التاريخ", "DATE"), new Date().toISOString().slice(0, 10)],
    [t("مقياس", "SCALE"), "1:" + den],
    [t("رقم اللوحة", "SHEET"), meta[1]]
  ];
  var out = DRAW.ln(18, y, W - 18, y, 1.2) +
    DRAW.tx(34, y + 30, meta[0], { size: 15, weight: 600, mono: false, rtl: true }) +
    DRAW.tx(34, y + 48, "Alarrab CodeVision AI · " + t("مخطط استرشادي مولّد آليًا", "AI-generated schematic — not for construction"), { size: 8, fill: THIN }) +
    DRAW.tx(34, y + 64, t("مراجعة أولية غير رسمية — يجب اعتمادها من مهندس مرخص", "Preliminary, unofficial — must be certified by a licensed engineer"), { size: 8, fill: AMBER });
  var colW = 138, startX = W - 30 - colW * 3;
  rows.forEach(function (r, i) {
    var cx = startX + (i % 3) * colW, cy = y + 22 + Math.floor(i / 3) * 34;
    out += DRAW.tx(cx, cy, r[0], { size: 7, fill: THIN, ls: ".6px" });
    var val = String(r[1]);
    // ellipsis on a word boundary rather than a hard cut mid-word
    if (val.length > 30) {
      var cut = val.slice(0, 30), sp = cut.lastIndexOf(" ");
      val = (sp > 16 ? cut.slice(0, sp) : cut) + "…";
    }
    out += DRAW.tx(cx, cy + 13, val, { size: val.length > 24 ? 8.5 : 9.5, mono: false, weight: 500, rtl: true });
  });
  return out + DRAW.ln(startX - 16, y, startX - 16, H - 18, 0.6, null, THIN);
};

DRAW.flags = function (key, W) {
  var rel = {
    site: ["setbacks", "plot", "massing"], ground: ["massing"], typical: ["massing"],
    elevation: ["massing"], section: ["massing"], parking: ["parking"], roof: ["massing"]
  }[key] || [];
  var list = checks().filter(function (c) {
    return c.status === "fail" && rel.indexOf(c.cat) >= 0;
  }).slice(0, 4);
  if (!list.length) { return ""; }
  var x = W - 330, y = 100;
  var out = DRAW.rc(x, y, 296, 22 + list.length * 16, { fill: "#fdf2f1", stroke: RED, sw: 0.7 }) +
    DRAW.tx(x + 10, y + 15, t("تنبيهات مطابقة (مسودة)", "COMPLIANCE FLAGS (draft)"), { size: 8, fill: RED, ls: ".5px" });
  list.forEach(function (c, i) {
    out += DRAW.tx(x + 286, y + 31 + i * 16, t(c.ar, c.en) + " ▲", { size: 8.5, fill: RED, mono: false, anchor: "end", rtl: true });
  });
  return out;
};

/* ============================ sheet assembly ============================ */

/* ==================== architectural plan engine ====================
 * Replaces the earlier area-slicing with a designed villa layout: rooms are
 * placed in three bands, walls carry real thickness, openings are cut out of
 * the walls, doors get swing arcs and rooms are furnished per type.
 * All dimensions are metres in the envelope's own coordinate space (0..W, 0..D)
 * with the street/front edge at y = 0.
 */

var WALL_EXT = 0.20, WALL_INT = 0.10, DOOR_W = 0.90;

/* Room layout as fractions of the buildable envelope. side: n=front, s=rear. */
function villaRooms(level, W, D) {
  var R = [];
  function add(key, ar, en, x0, y0, x1, y1, type, door, win) {
    R.push({ key: key, ar: ar, en: en, x: x0 * W, y: y0 * D,
             w: (x1 - x0) * W, h: (y1 - y0) * D, type: type,
             door: door || null, win: win || [] });
  }
  /* A plot twice the size does not want a toilet twice the size. Service
     rooms are sized in metres and clamped; the extra area goes to the living
     spaces, and past a certain floor plate it buys extra rooms instead. */
  function band(metres, lo, hi) {
    return Math.min(Math.max(metres, lo), hi) / D;   // depth as a fraction
  }
  function col(metres, lo, hi) {
    return Math.min(Math.max(metres, lo), hi) / W;   // width as a fraction
  }
  var big = W * D >= 200;            // large floor plate: run the extended program
  var svc = band(0.22 * D, 2.6, 3.8);          // circulation + service band
  var wcW = col(0.26 * W, 1.7, 2.8);           // guest WC / secondary bath

  if (level === "ground") {
    var fdep = band(0.34 * D, 4.8, 6.4);       // front band: majlis + entry
    var y1 = fdep, y2 = fdep + svc;
    add("majlis", "مجلس", "Majlis", 0, 0, 0.58, y1, "majlis",
        { side: "s", at: 0.72 },
        [{ side: "n", at: 0.5, len: 2.0 }, { side: "w", at: 0.5, len: 1.6 }]);
    add("entry", "مدخل", "Entry", 0.58, 0, 1, y1, "entry",
        { side: "n", at: 0.5, main: true },
        [{ side: "e", at: 0.5, len: 1.2 }]);
    add("wc", "دورة مياه", "WC", 0, y1, wcW, y2, "wc",
        { side: "e", at: 0.5 },
        [{ side: "w", at: 0.5, len: 0.6 }]);
    add("hall", "صالة توزيع ودرج", "Hall and stair", wcW, y1, 1, y2, "stair", null, []);
    if (big) {
      add("living", "صالة معيشة", "Family living", 0, y2, 0.42, 1, "living",
          { side: "n", at: 0.55 },
          [{ side: "w", at: 0.55, len: 1.8 }, { side: "s", at: 0.5, len: 2.0 }]);
      add("dining", "صالة طعام", "Dining", 0.42, y2, 0.68, 1, "dining",
          { side: "n", at: 0.5 },
          [{ side: "s", at: 0.5, len: 1.6 }]);
      add("kitchen", "مطبخ", "Kitchen", 0.68, y2, 1, 1, "kitchen",
          { side: "n", at: 0.5 },
          [{ side: "s", at: 0.5, len: 1.4 }, { side: "e", at: 0.6, len: 1.2 }]);
    } else {
      add("living", "صالة معيشة", "Family living", 0, y2, 0.58, 1, "living",
          { side: "n", at: 0.55 },
          [{ side: "w", at: 0.55, len: 1.8 }, { side: "s", at: 0.5, len: 2.0 }]);
      add("kitchen", "مطبخ", "Kitchen", 0.58, y2, 1, 1, "kitchen",
          { side: "n", at: 0.5 },
          [{ side: "s", at: 0.5, len: 1.4 }, { side: "e", at: 0.6, len: 1.2 }]);
    }
  } else {
    var mdep = band(0.38 * D, 5.0, 6.6);       // master band
    var z1 = mdep, z2 = mdep + svc;
    var mW = big ? 0.40 : 0.60;                // master takes less of a wide plate
    var mbW = big ? 0.64 : 1.0;
    add("master", "غرفة نوم رئيسية", "Master bedroom", 0, 0, mW, z1, "bed_master",
        { side: "s", at: 0.75 },
        [{ side: "n", at: 0.5, len: 1.8 }, { side: "w", at: 0.5, len: 1.4 }]);
    add("mbath", "حمام رئيسي", "Master bath", mW, 0, mbW, z1, "bath",
        { side: "s", at: 0.5 },
        [{ side: "e", at: 0.5, len: 0.8 }]);
    if (big) {
      add("bed4", "غرفة نوم ٤", "Bedroom 4", mbW, 0, 1, z1, "bed",
          { side: "s", at: 0.5 },
          [{ side: "n", at: 0.5, len: 1.4 }, { side: "e", at: 0.5, len: 1.4 }]);
    }
    add("bath", "حمام", "Bathroom", 0, z1, wcW, z2, "wc",
        { side: "e", at: 0.5 },
        [{ side: "w", at: 0.5, len: 0.6 }]);
    add("landing", "بسطة ودرج", "Landing and stair", wcW, z1, 1, z2, "stair", null, []);
    add("bed2", "غرفة نوم ٢", "Bedroom 2", 0, z2, 0.50, 1, "bed",
        { side: "n", at: 0.6 },
        [{ side: "w", at: 0.55, len: 1.4 }, { side: "s", at: 0.5, len: 1.4 }]);
    add("bed3", "غرفة نوم ٣", "Bedroom 3", 0.50, z2, 1, 1, "bed",
        { side: "n", at: 0.4 },
        [{ side: "s", at: 0.5, len: 1.4 }, { side: "e", at: 0.55, len: 1.4 }]);
  }
  return R;
}

/* Absolute coordinates of an opening on a room edge, in metres. */
function edgePoint(r, side, at, len) {
  if (side === "n") { return { x: r.x + r.w * at - len / 2, y: r.y, horiz: true, len: len }; }
  if (side === "s") { return { x: r.x + r.w * at - len / 2, y: r.y + r.h, horiz: true, len: len }; }
  if (side === "w") { return { x: r.x, y: r.y + r.h * at - len / 2, horiz: false, len: len }; }
  return { x: r.x + r.w, y: r.y + r.h * at - len / 2, horiz: false, len: len };
}

/* Door: white gap through the wall, leaf line and quarter-circle swing. */
function drawDoor(r, m, ox, oy) {
  var d = r.door;
  if (!d) { return ""; }
  var X = m.X, Y = m.Y, Sc = m.S;
  var p = edgePoint(r, d.side, d.at, DOOR_W);
  var t = (d.side === "n" || d.side === "s") ? WALL_INT : WALL_INT;
  var out = "";
  if (p.horiz) {
    out += DRAW.rc(X(ox + p.x), Y(oy + p.y) - Sc(t) / 2 - 0.4, Sc(DOOR_W), Sc(t) + 0.8,
      { fill: "#fff", stroke: null });
    var yy = Y(oy + p.y), x0 = X(ox + p.x), x1 = X(ox + p.x + DOOR_W);
    var dir = d.side === "n" ? 1 : -1;
    out += DRAW.ln(x0, yy, x0, yy + dir * Sc(DOOR_W), 0.7);
    out += '<path d="M' + f2(x0) + " " + f2(yy + dir * Sc(DOOR_W)) + " A" + f2(Sc(DOOR_W)) + " " +
      f2(Sc(DOOR_W)) + " 0 0 " + (dir > 0 ? 0 : 1) + " " + f2(x1) + " " + f2(yy) +
      '" fill="none" stroke="' + THIN + '" stroke-width="0.45"/>';
  } else {
    out += DRAW.rc(X(ox + p.x) - Sc(t) / 2 - 0.4, Y(oy + p.y), Sc(t) + 0.8, Sc(DOOR_W),
      { fill: "#fff", stroke: null });
    var xx = X(ox + p.x), y0 = Y(oy + p.y), y1 = Y(oy + p.y + DOOR_W);
    var dx = d.side === "w" ? 1 : -1;
    out += DRAW.ln(xx, y0, xx + dx * Sc(DOOR_W), y0, 0.7);
    out += '<path d="M' + f2(xx + dx * Sc(DOOR_W)) + " " + f2(y0) + " A" + f2(Sc(DOOR_W)) + " " +
      f2(Sc(DOOR_W)) + " 0 0 " + (dx > 0 ? 1 : 0) + " " + f2(xx) + " " + f2(y1) +
      '" fill="none" stroke="' + THIN + '" stroke-width="0.45"/>';
  }
  return out;
}

/* Window: gap in the external wall with two sill lines. */
function drawWindow(r, w, m, ox, oy, W, D) {
  var X = m.X, Y = m.Y, Sc = m.S;
  var p = edgePoint(r, w.side, w.at, w.len);
  // only cut windows in the external envelope
  var onEdge = (w.side === "n" && Math.abs(p.y) < 0.01) || (w.side === "s" && Math.abs(p.y - D) < 0.01) ||
               (w.side === "w" && Math.abs(p.x) < 0.01) || (w.side === "e" && Math.abs(p.x - W) < 0.01);
  if (!onEdge) { return ""; }
  var out = "", t = WALL_EXT;
  if (p.horiz) {
    out += DRAW.rc(X(ox + p.x), Y(oy + p.y) - Sc(t) / 2 - 0.3, Sc(w.len), Sc(t) + 0.6, { fill: "#fff", stroke: null });
    out += DRAW.ln(X(ox + p.x), Y(oy + p.y) - Sc(t) / 3, X(ox + p.x + w.len), Y(oy + p.y) - Sc(t) / 3, 0.5);
    out += DRAW.ln(X(ox + p.x), Y(oy + p.y) + Sc(t) / 3, X(ox + p.x + w.len), Y(oy + p.y) + Sc(t) / 3, 0.5);
  } else {
    out += DRAW.rc(X(ox + p.x) - Sc(t) / 2 - 0.3, Y(oy + p.y), Sc(t) + 0.6, Sc(w.len), { fill: "#fff", stroke: null });
    out += DRAW.ln(X(ox + p.x) - Sc(t) / 3, Y(oy + p.y), X(ox + p.x) - Sc(t) / 3, Y(oy + p.y + w.len), 0.5);
    out += DRAW.ln(X(ox + p.x) + Sc(t) / 3, Y(oy + p.y), X(ox + p.x) + Sc(t) / 3, Y(oy + p.y + w.len), 0.5);
  }
  return out;
}

/* ---------------- furniture catalogue ----------------
 * Each piece is drawn as a recognisable symbol and carries a tag number so
 * the interior sheets can key a schedule to it. FF_USED collects the codes
 * used while a sheet is being built. */
/* Standard component library. The tag is the bubble on the plan, the code is
 * the catalogue reference carried into the schedule and into the 3D model in
 * tools/render/library.py, so a drawing, a schedule and a visual all name the
 * same component. Keep the codes in step with CATALOGUE there. */
var FF = {
  bench:    ["01", "MAJ-201", "جلسة مجلس عربي", "Arabic majlis seating", "مجرى × ٨٠٠ × ٤٢٠"],
  ctable:   ["02", "TBL-401", "طاولة وسط", "Coffee table", "١١٠٠ × ٥٥٠ × ٤٠٠"],
  sofa:     ["03", "SOF-301", "كنبة ٣ مقاعد", "Three-seat sofa", "٢٤٠٠ × ٩٠٠ × ٧٢٠"],
  armchair: ["04", "ARM-101", "كرسي مفرد", "Armchair", "٧٥٠ × ٧٨٠ × ٧٤٠"],
  tv:       ["05", "TVU-402", "وحدة تلفزيون", "TV unit", "١٨٠٠ × ٤٢٠ × ٥٠٠"],
  rug:      ["06", "RUG-901", "سجادة", "Rug", "حسب التوزيع"],
  dining:   ["07", "TBL-501", "طاولة طعام", "Dining table", "١٠٠٠ × ٧٠٠ × ٧٥٠"],
  chair:    ["07A", "CHR-501", "كرسي طعام", "Dining chair", "٤٥٠ × ٤٥٠ × ٩٥٠"],
  counter:  ["08", "KIT-701", "قواعد مطبخ", "Kitchen base units", "مجرى × ٦٢٠ × ٩٠٠"],
  upper:    ["08A", "KIT-702", "وحدات علوية", "Kitchen wall units", "مجرى × ٣٥٠ × ٧٢٠"],
  sink:     ["09", "SNK-704", "حوض جلي ومخلط", "Sink and mixer", "٥٦٠ × ٤٢٠"],
  hob:      ["10", "HOB-705", "موقد غاز", "Gas hob", "٦٠٠ × ٥٢٠"],
  fridge:   ["11", "FRG-706", "ثلاجة", "Refrigerator", "٦٢٠ × ٧٠٠ × ١٨٠٠"],
  bed2:     ["12", "BED-601", "سرير مزدوج", "Double bed", "١٨٠٠ × ٢٠٠٠ × ١١٠٠"],
  bed1:     ["13", "BED-602", "سرير مفرد", "Single bed", "١٢٠٠ × ٢٠٠٠ × ١١٠٠"],
  night:    ["14", "NIG-603", "كومودينو", "Bedside cabinet", "٤٥٠ × ٤٥٠ × ٥٠٠"],
  wardrobe: ["15", "WRD-604", "دولاب ملابس", "Wardrobe", "٢٠٠٠ × ٦٠٠ × ٢٠٠٠"],
  desk:     ["16", "DSK-605", "مكتب دراسة", "Study desk", "١٠٠٠ × ٥٥٠ × ٧٥٠"],
  wc:       ["17", "WCP-801", "مرحاض", "WC pan and cistern", "٣٧٠ × ٦٠٠ × ٨٢٠"],
  basin:    ["18", "BAS-802", "مغسلة وخزانة", "Basin and vanity", "٦٠٠ × ٤٥٠ × ٨٥٠"],
  shower:   ["19", "SHW-803", "دش وقاطع زجاجي", "Shower and screen", "٩٠٠ × ٩٠٠ × ٢٠٠٠"],
  console:  ["20", "CON-403", "كونسول مدخل", "Entry console", "١١٠٠ × ٣٦٠ × ٨٥٠"],
  pendant:  ["21", "LGT-903", "مدلاة", "Pendant light", "٤٠٠ قطر"],
  curtain:  ["22", "CUR-904", "ستارة", "Curtain panel", "حسب الفتحة"]
};
var FF_USED = [];
function ffUse(k) { if (FF[k] && FF_USED.indexOf(k) < 0) { FF_USED.push(k); } }

var FURN = "#7d8c86", FURN_FILL = "#eef1f0", FURN_SOFT = "#f7f9f8";

function planFurniture(r, m, ox, oy, opts) {
  opts = opts || {};
  var X = m.X, Y = m.Y, Sc = m.S, out = "", pad = 0.12;
  var W = r.w, D = r.h;

  function box(x, y, w, h, o) {
    o = o || {};
    if (w <= 0.04 || h <= 0.04) { return ""; }
    return DRAW.rc(X(ox + r.x + x), Y(oy + r.y + y), Sc(w), Sc(h),
      { sw: o.sw || 0.5, fill: o.fill === null ? "none" : (o.fill || FURN_FILL),
        stroke: o.stroke || FURN, dash: o.dash });
  }
  function ln(x1, y1, x2, y2, sw) {
    return DRAW.ln(X(ox + r.x + x1), Y(oy + r.y + y1), X(ox + r.x + x2), Y(oy + r.y + y2),
      sw || 0.4, null, FURN);
  }
  function circ(cx, cy, rad, fill) {
    return '<circle cx="' + f2(X(ox + r.x + cx)) + '" cy="' + f2(Y(oy + r.y + cy)) + '" r="' +
      f2(Sc(rad)) + '" fill="' + (fill || FURN_SOFT) + '" stroke="' + FURN + '" stroke-width="0.4"/>';
  }
  function ell(cx, cy, rx, ry) {
    return '<ellipse cx="' + f2(X(ox + r.x + cx)) + '" cy="' + f2(Y(oy + r.y + cy)) + '" rx="' +
      f2(Sc(rx)) + '" ry="' + f2(Sc(ry)) + '" fill="' + FURN_SOFT + '" stroke="' + FURN + '" stroke-width="0.4"/>';
  }
  /* numbered tag, interior sheets only */
  function tag(k, cx, cy) {
    ffUse(k);
    if (!opts.tags) { return ""; }
    return '<circle cx="' + f2(X(ox + r.x + cx)) + '" cy="' + f2(Y(oy + r.y + cy)) +
      '" r="5.6" fill="#fff" stroke="#0f6b54" stroke-width="0.7"/>' +
      DRAW.tx(X(ox + r.x + cx), Y(oy + r.y + cy) + 2.6, FF[k][0],
        { size: 5.6, anchor: "middle", fill: "#0f6b54", weight: 600 });
  }

  /* ---- seating: a bench with individual cushions ---- */
  function bench(x, y, w, h, horiz) {
    var s = "", n = Math.max(1, Math.round((horiz ? w : h) / 0.62));
    s += box(x, y, w, h);
    for (var i = 1; i < n; i++) {
      s += horiz ? ln(x + w * i / n, y, x + w * i / n, y + h)
                 : ln(x, y + h * i / n, x + w, y + h * i / n);
    }
    // back cushion strip
    s += horiz ? ln(x, y + h * 0.26, x + w, y + h * 0.26)
               : ln(x + w * 0.26, y, x + w * 0.26, y + h);
    return s;
  }

  if (r.type === "majlis") {
    var sd = Math.min(0.80, W * 0.2, D * 0.2);
    out += bench(pad, pad, W - 2 * pad, sd, true);
    out += bench(pad, pad + sd, sd, D - 2 * pad - sd, false);
    out += bench(W - pad - sd, pad + sd, sd, D - 2 * pad - sd, false);
    out += tag("bench", pad + sd * 0.5, pad + sd * 0.5);
    var rw = Math.max(0.5, W - 2 * (pad + sd) - 0.3), rh = Math.max(0.5, D - 2 * pad - sd - 0.5);
    out += box((W - rw) / 2, pad + sd + 0.25, rw, rh, { fill: null, dash: "3 2", sw: 0.4 });
    out += tag("rug", (W - rw) / 2 + rw * 0.18, pad + sd + 0.25 + rh * 0.82);
    var tw = Math.min(1.1, rw * 0.55), th = Math.min(0.55, rh * 0.32);
    out += box((W - tw) / 2, pad + sd + 0.25 + (rh - th) / 2, tw, th);
    out += tag("ctable", W / 2, pad + sd + 0.25 + rh / 2);

  } else if (r.type === "living") {
    // One 2.4 m sofa marooned in a 54 m² room reads as unfurnished. A seating
    // group is sized to the room it sits in: the sofa grows, chairs come in to
    // face it, and a rug ties the group together.
    var big = W * D >= 28;
    var sofaD = Math.min(0.95, D * 0.2);
    var sofaW = Math.max(1.9, Math.min(big ? 3.0 : 2.4, W - 2 * pad - 0.4));
    var sx = (W - sofaW) / 2, sy = D - pad - sofaD;
    var ctw = Math.max(0.8, Math.min(big ? 1.5 : 1.1, W * 0.30));
    var cth = Math.max(0.45, Math.min(big ? 0.80 : 0.55, D * 0.13));
    var ctx = (W - ctw) / 2, cty = sy - cth - (big ? 0.60 : 0.35);
    if (big) {                                   // rug under the whole group
      var rgw = Math.min(W - 2 * pad - 0.2, sofaW + 2.6);
      var rgh = Math.min(D * 0.46, sofaD + cth + 2.0);
      out += box((W - rgw) / 2, sy + sofaD - rgh, rgw, rgh, { fill: FURN_SOFT });
      out += tag("rug", (W - rgw) / 2 + 0.45, sy + sofaD - rgh + 0.3);
    }
    out += box(sx, sy, sofaW, sofaD);                       // sofa body
    out += box(sx, sy, sofaW, sofaD * 0.3);                 // back
    out += box(sx, sy + sofaD * 0.3, 0.2, sofaD * 0.7);     // arms
    out += box(sx + sofaW - 0.2, sy + sofaD * 0.3, 0.2, sofaD * 0.7);
    out += ln(sx + sofaW / 3, sy + sofaD * 0.3, sx + sofaW / 3, sy + sofaD);
    out += ln(sx + 2 * sofaW / 3, sy + sofaD * 0.3, sx + 2 * sofaW / 3, sy + sofaD);
    out += tag("sofa", sx + sofaW * 0.5, sy + sofaD * 0.62);
    var tvW = Math.max(1.4, Math.min(big ? 2.6 : 1.8, W * 0.5));
    out += box((W - tvW) / 2, pad, tvW, Math.min(0.5, D * 0.1));
    out += ln((W - tvW) / 2 + tvW * 0.2, pad + 0.06, (W + tvW) / 2 - tvW * 0.2, pad + 0.06, 0.8);
    out += tag("tv", W / 2, pad + 0.2);
    var acw = Math.min(0.85, W * 0.18);
    if (big) {                                   // a chair each side, facing in
      var ay = cty + cth / 2 - acw / 2;
      out += box(ctx - 0.55 - acw, ay, acw, acw);
      out += ln(ctx - 0.55 - acw, ay, ctx - 0.55 - acw, ay + acw);
      out += box(ctx + ctw + 0.55, ay, acw, acw);
      out += ln(ctx + ctw + 0.55 + acw, ay, ctx + ctw + 0.55 + acw, ay + acw);
      out += tag("armchair", ctx - 0.55 - acw / 2, ay + acw / 2);
      out += tag("armchair", ctx + ctw + 0.55 + acw / 2, ay + acw / 2);
    } else if (W > 3.2) {
      out += box(pad, D * 0.45, acw, acw); out += ln(pad, D * 0.45, pad + acw, D * 0.45);
      out += tag("armchair", pad + acw / 2, D * 0.45 + acw / 2);
    }
    out += box(ctx, cty, ctw, cth);
    out += tag("ctable", W / 2, cty + cth / 2);

  } else if (r.type === "dining") {
    // a dining room seats the household: a long table with a chair each side
    var dtW = Math.min(1.10, W - 2 * pad - 0.9), dtH = Math.min(2.20, D * 0.44);
    var dtx = (W - dtW) / 2, dty = (D - dtH) / 2;
    out += box(dtx, dty, dtW, dtH);
    out += tag("dining", dtx + dtW / 2, dty + dtH / 2);
    var ch = 0.32, cg = 0.09, perSide = Math.max(2, Math.min(4, Math.floor(dtH / 0.70)));
    for (var q = 0; q < perSide; q++) {
      var cy2 = dty + dtH * (q + 0.5) / perSide - ch / 2;
      out += box(dtx - cg - ch, cy2, ch, ch);
      out += box(dtx + dtW + cg, cy2, ch, ch);
    }
    out += box(dtx + dtW / 2 - ch / 2, dty - cg - ch, ch, ch);
    out += box(dtx + dtW / 2 - ch / 2, dty + dtH + cg, ch, ch);
    var sbW = Math.min(1.6, W * 0.42);
    out += box((W - sbW) / 2, pad, sbW, Math.min(0.45, D * 0.09));
    out += tag("console", W / 2, pad + 0.22);

  } else if (r.type === "kitchen") {
    var c = Math.min(0.62, W * 0.26, D * 0.22);
    out += box(pad, pad, W - 2 * pad, c);                    // main run
    out += box(pad, pad + c, c, D * 0.5);                    // return leg
    out += tag("counter", W * 0.5, pad + c * 0.5);
    out += ell(W * 0.34, pad + c / 2, Math.min(0.24, c * 0.4), Math.min(0.17, c * 0.3));
    out += tag("sink", W * 0.34, pad + c + 0.22);
    var hx = W * 0.62;
    out += box(hx, pad + c * 0.12, c * 0.9, c * 0.76, { fill: FURN_SOFT });
    out += circ(hx + c * 0.24, pad + c * 0.3, c * 0.11) + circ(hx + c * 0.66, pad + c * 0.3, c * 0.11) +
           circ(hx + c * 0.24, pad + c * 0.62, c * 0.11) + circ(hx + c * 0.66, pad + c * 0.62, c * 0.11);
    out += tag("hob", hx + c * 0.45, pad + c + 0.22);
    out += box(pad, pad + c + D * 0.5, c, Math.min(0.7, D * 0.16));
    out += ln(pad + c * 0.75, pad + c + D * 0.5, pad + c * 0.75, pad + c + D * 0.5 + Math.min(0.7, D * 0.16));
    out += tag("fridge", pad + c * 0.45, pad + c + D * 0.5 + 0.3);
    var chair = 0.30, gap = 0.08;
    var dw = Math.min(1.0, W - c - 2 * pad - 0.3), dh = Math.min(0.70, D * 0.18);
    // keep the chair ring inside the room: it must clear the walls on both sides
    var need = dh + 2 * (chair + gap);
    if (dw > 0.55 && dh > 0.38 && need < D - 2 * pad - c) {
      // centre the table in the floor left free by the counter return
      var dx = pad + c + (W - 2 * pad - c - dw) / 2, dy = D - pad - chair - gap - dh;
      out += ell(dx + dw / 2, dy + dh / 2, dw / 2, dh / 2);
      for (var q = 0; q < 4; q++) {
        var ax = dx + dw * (q < 2 ? 0.28 : 0.72);
        var ay = (q % 2) ? dy + dh + gap : dy - gap - chair;
        if (ay >= pad && ay + chair <= D - pad) { out += box(ax - 0.16, ay, 0.32, chair); }
      }
      out += tag("dining", dx + dw / 2, dy + dh / 2);
    }

  } else if (r.type === "bed_master" || r.type === "bed") {
    var isM = r.type === "bed_master";
    var bf = bedFrame(r), LW = bf.LW, LD = bf.LD;
    // u along the headboard wall, v away from it; bf.rect/bf.pt put it on
    // whichever wall is actually free
    function bbox(u, v, uw, vh, o) { var q = bf.rect(u, v, uw, vh); return box(q[0], q[1], q[2], q[3], o); }
    function bln(u1, v1, u2, v2, sw) {
      var a = bf.pt(u1, v1), b2 = bf.pt(u2, v2);
      return ln(a[0], a[1], b2[0], b2[1], sw);
    }
    function btag(t, u, v) { var q = bf.pt(u, v); return tag(t, q[0], q[1]); }

    var bw = Math.min(isM ? 1.8 : 1.2, LW * 0.5), bh = Math.min(2.0, LD * 0.48);
    var bx = (LW - bw) / 2, by = pad + 0.06;
    out += bbox(bx, by, bw, bh);                              // mattress
    out += bbox(bx, by, bw, bh * 0.2, { fill: FURN_SOFT });   // pillow band
    if (isM) {
      out += bbox(bx + 0.06, by + 0.05, bw / 2 - 0.09, bh * 0.15, { fill: "#fff" });
      out += bbox(bx + bw / 2 + 0.03, by + 0.05, bw / 2 - 0.09, bh * 0.15, { fill: "#fff" });
    } else {
      out += bbox(bx + bw * 0.2, by + 0.05, bw * 0.6, bh * 0.15, { fill: "#fff" });
    }
    out += bln(bx, by + bh * 0.42, bx + bw, by + bh * 0.42);  // duvet fold
    out += btag(isM ? "bed2" : "bed1", bx + bw / 2, by + bh * 0.72);
    var nt = Math.min(0.45, (LW - bw) / 2 - pad - 0.04);
    if (nt > 0.22) {
      out += bbox(bx - nt - 0.05, by, nt, nt); out += bbox(bx + bw + 0.05, by, nt, nt);
      out += btag("night", bx - nt / 2 - 0.05, by + nt / 2);
    }
    // a bed alone in a 60 m² room reads as unfurnished: the wardrobe run grows
    // with the wall it sits on, and a large room earns a rug and a chair
    var bigBed = LW * LD >= 26;
    var ww = Math.max(1.6, Math.min(bigBed ? 3.6 : 2.0, LW - 2 * pad));
    var wd = Math.min(0.65, LD * 0.15);
    if (bigBed) {
      var brw = Math.min(LW - 2 * pad - 0.2, bw + 2.2), brh = Math.min(LD * 0.42, bh + 1.0);
      out += bbox((LW - brw) / 2, by - 0.25, brw, brh, { fill: FURN_SOFT });
      out += btag("rug", (LW - brw) / 2 + 0.4, by - 0.25 + 0.3);
    }
    out += bbox((LW - ww) / 2, LD - pad - wd, ww, wd);
    out += bln((LW - ww) / 2, LD - pad - wd * 0.7, (LW + ww) / 2, LD - pad - wd * 0.7);
    var leaves = Math.max(3, Math.round(ww / 0.6));
    for (var k2 = 1; k2 < leaves; k2++) { out += bln((LW - ww) / 2 + ww * k2 / leaves, LD - pad - wd, (LW - ww) / 2 + ww * k2 / leaves, LD - pad); }
    out += btag("wardrobe", LW / 2, LD - pad - wd / 2);
    if (bigBed) {
      var rc = 0.8;
      out += bbox(pad, LD * 0.52, rc, rc);
      out += bln(pad, LD * 0.52, pad, LD * 0.52 + rc);
      out += btag("armchair", pad + rc / 2, LD * 0.52 + rc / 2);
    }
    if (!isM && LW > 2.8) {
      var dk = Math.min(1.0, LW * 0.35);
      out += bbox(pad, LD * 0.52, dk, Math.min(0.55, LD * 0.13));
      out += btag("desk", pad + dk / 2, LD * 0.52 + 0.2);
    }

  } else if (r.type === "bath" || r.type === "wc") {
    var bs = Math.min(0.40, W * 0.26, D * 0.2);
    out += ell(pad + bs * 0.75, pad + bs * 0.5, bs * 0.75, bs * 0.5);   // basin
    out += tag("basin", pad + bs * 0.75, pad + bs * 0.5);
    var ty = pad + bs + 0.28;
    out += box(pad, ty, bs * 0.95, bs * 0.34, { fill: FURN_SOFT });      // cistern
    out += ell(pad + bs * 0.48, ty + bs * 0.34 + bs * 0.42, bs * 0.42, bs * 0.5);
    out += tag("wc", pad + bs * 0.48, ty + bs * 0.75);
    if (r.type === "bath") {
      var sh = Math.min(0.95, W - 2 * pad - bs * 1.6 - 0.1, D * 0.38);
      if (sh > 0.5) {
        var shx = W - pad - sh, shy = D - pad - sh;
        out += box(shx, shy, sh, sh, { fill: FURN_SOFT });
        out += ln(shx, shy, shx + sh, shy + sh); out += ln(shx + sh, shy, shx, shy + sh);
        out += circ(shx + sh / 2, shy + sh / 2, sh * 0.09, "#fff");
        out += tag("shower", shx + sh / 2, shy + sh * 0.2);
      }
    }

  } else if (r.type === "stair") {
    var run = Math.min(D - 2 * pad, 3.4), fl = Math.min(1.1, W * 0.4), steps = 9;
    var sx2 = pad + 0.08, sy2 = (D - run) / 2;
    out += box(sx2, sy2, fl, run, { fill: null });
    for (var i2 = 1; i2 < steps; i2++) { out += ln(sx2, sy2 + run * i2 / steps, sx2 + fl, sy2 + run * i2 / steps); }
    out += ln(sx2 + fl / 2, sy2 + run * 0.88, sx2 + fl / 2, sy2 + run * 0.10, 0.7);
    out += ln(sx2 + fl / 2, sy2 + run * 0.10, sx2 + fl * 0.3, sy2 + run * 0.24, 0.7);
    out += ln(sx2 + fl / 2, sy2 + run * 0.10, sx2 + fl * 0.7, sy2 + run * 0.24, 0.7);

  } else if (r.type === "entry") {
    var cw = Math.min(1.1, W * 0.45);
    out += box((W - cw) / 2, D - pad - 0.36, cw, 0.36);
    out += tag("console", W / 2, D - pad - 0.18);
    var rw2 = Math.min(1.4, W * 0.5), rh2 = Math.min(0.9, D * 0.3);
    out += box((W - rw2) / 2, D * 0.3, rw2, rh2, { fill: null, dash: "3 2", sw: 0.4 });
    out += tag("rug", (W - rw2) / 2 + rw2 * 0.2, D * 0.3 + rh2 * 0.8);
  }
  return out;
}

/* ---------------- finishes (mirrors app/agents/interior.py FINISHES) ----------------
 * [code, floor_ar, floor_en, wall_ar, wall_en, ceiling_ar, ceiling_en] */
var FINISH = {
  majlis: ["F1",
    "رخام أو بورسلين مقاس كبير", "Large-format porcelain or marble",
    "دهان مع كسوة خشبية جزئية", "Paint with partial timber panelling",
    "جبسبورد مع كورنيش وإنارة مخفية", "Gypsum board with cove lighting"],
  entry: ["F1",
    "رخام أو بورسلين مقاس كبير", "Large-format porcelain or marble",
    "دهان مع كسوة خشبية جزئية", "Paint with partial timber panelling",
    "جبسبورد مع كورنيش وإنارة مخفية", "Gypsum board with cove lighting"],
  living: ["F2",
    "بورسلين مصقول", "Polished porcelain",
    "دهان قابل للغسل", "Washable paint",
    "جبسبورد مع إنارة موزعة", "Gypsum board with distributed lighting"],
  dining: ["F2",
    "بورسلين مقاس كبير", "Large-format porcelain",
    "دهان مع كسوة خشبية خلف الطاولة", "Paint with timber panelling behind the table",
    "جبسبورد مع إنارة معلقة فوق الطاولة", "Gypsum board with a pendant over the table"],
  bed: ["F3",
    "بورسلين أو باركيه هندسي", "Porcelain or engineered timber",
    "دهان مطفي", "Matt paint",
    "جبسبورد مع إنارة محيطية", "Gypsum board with perimeter lighting"],
  bed_master: ["F3",
    "بورسلين أو باركيه هندسي", "Porcelain or engineered timber",
    "دهان مطفي", "Matt paint",
    "جبسبورد مع إنارة محيطية", "Gypsum board with perimeter lighting"],
  kitchen: ["F4",
    "بورسلين مقاوم للانزلاق R10", "Anti-slip porcelain R10",
    "سيراميك حتى السقف خلف مناطق العمل", "Full-height ceramic behind work zones",
    "جبسبورد مقاوم للرطوبة", "Moisture-resistant gypsum board"],
  bath: ["F5",
    "بورسلين مقاوم للانزلاق R11 مع عزل مائي", "Anti-slip porcelain R11 over tanking",
    "سيراميك حتى السقف مع عزل مائي", "Full-height ceramic over tanking",
    "جبسبورد مقاوم للرطوبة مع فتحة خدمة", "Moisture-resistant gypsum with access hatch"],
  wc: ["F5",
    "بورسلين مقاوم للانزلاق R11 مع عزل مائي", "Anti-slip porcelain R11 over tanking",
    "سيراميك حتى السقف مع عزل مائي", "Full-height ceramic over tanking",
    "جبسبورد مقاوم للرطوبة مع فتحة خدمة", "Moisture-resistant gypsum with access hatch"],
  stair: ["F6",
    "بورسلين مقاوم للتآكل", "Hard-wearing porcelain",
    "دهان قابل للغسل مع حماية زوايا", "Washable paint with corner guards",
    "جبسبورد مع إنارة خطية", "Gypsum board with linear lighting"]
};

/* Slab depth from the span, mirroring app/agents/structural.py so the section
 * and the structural report describe the same building. */
/* Margin around a floor plan, in metres. A fixed margin left a small villa
 * floating in white space on an A3 sheet. */
function planPad(g) { return Math.max(1.4, 0.13 * Math.max(g.bw, g.bd)); }

function slabThickness(g) {
  var bw = Math.max(1, g.bw), bd = Math.max(1, g.bd);
  var nw = Math.max(1, Math.ceil(bw / 6)), nd = Math.max(1, Math.ceil(bd / 6));
  var span = Math.max(bw / nw, bd / nd);
  var ratio = span <= 5 ? 28 : (span <= 7.5 ? 33 : (span <= 9.5 ? 36 : 42));
  return Math.max(0.15, Math.ceil(span * 1000 / ratio / 10) * 10 / 1000);
}

/* ---------------- the plan renderer ---------------- */
function drawPlan(m, level, opts) {
  opts = opts || {};
  var g = m.g, X = m.X, Y = m.Y, Sc = m.S, ox = planPad(g), oy = planPad(g);
  var W = g.bw, D = g.bd, out = "";
  var rooms = villaRooms(level, W, D);

  // slab / floor field
  out += DRAW.rc(X(ox), Y(oy), Sc(W), Sc(D), { fill: "#fff", sw: 0 });

  // internal partitions: stroking each room draws shared walls at full thickness
  rooms.forEach(function (r) {
    out += DRAW.rc(X(ox + r.x), Y(oy + r.y), Sc(r.w), Sc(r.h),
      { sw: Math.max(1.1, Sc(WALL_INT)), fill: "none" });
  });
  // external envelope
  out += DRAW.rc(X(ox), Y(oy), Sc(W), Sc(D), { sw: Math.max(2, Sc(WALL_EXT)), fill: "none" });

  // openings cut through the walls
  rooms.forEach(function (r) {
    r.win.forEach(function (w) { out += drawWindow(r, w, m, ox, oy, W, D); });
  });
  rooms.forEach(function (r) { out += drawDoor(r, m, ox, oy); });

  // furniture
  rooms.forEach(function (r) { out += planFurniture(r, m, ox, oy, opts); });

  // labels
  rooms.forEach(function (r) {
    var cx = X(ox + r.x + r.w / 2), cy = Y(oy + r.y + r.h / 2);
    var area = r.w * r.h;
    var fits = Sc(r.w) > 42 && Sc(r.h) > 26;
    if (!fits) {
      out += DRAW.tx(cx, cy, t(r.ar, r.en).slice(0, 9),
        { size: 6.5, anchor: "middle", mono: false, rtl: true, fill: THIN });
      return;
    }
    var lift = r.type === "stair" ? Sc(r.h) * 0.34 : 0;
    var fs = Math.min(10, Math.max(7.5, Sc(r.w) / 10));
    var name = t(r.ar, r.en);
    var extra = (opts.finishes && FINISH[r.type]) ? 11 : 0;
    // white halo keeps the label legible where it lands on furniture
    var hw = Math.max(46, name.length * fs * 0.52), hh = 20 + extra;
    out += DRAW.rc(cx - hw / 2, cy - 13 - lift, hw, hh, { fill: "#fff", stroke: null });
    out += DRAW.tx(cx, cy - 3 - lift, name,
      { size: fs, anchor: "middle", mono: false, weight: 500, rtl: true });
    out += DRAW.tx(cx, cy + 7 - lift, fmt(area, 1) + " m²",
      { size: 7.2, anchor: "middle", fill: THIN });
    if (extra) {
      out += DRAW.tx(cx, cy + 17 - lift, FINISH[r.type][0],
        { size: 7, anchor: "middle", fill: "#0f6b54", weight: 600 });
    }
  });

  // dimension chains from the room grid
  var xs = [0], ys = [0];
  rooms.forEach(function (r) {
    [r.x, r.x + r.w].forEach(function (v) { if (!xs.some(function (a) { return Math.abs(a - v) < 0.05; })) { xs.push(v); } });
    [r.y, r.y + r.h].forEach(function (v) { if (!ys.some(function (a) { return Math.abs(a - v) < 0.05; })) { ys.push(v); } });
  });
  xs.sort(function (a, b) { return a - b; });
  ys.sort(function (a, b) { return a - b; });
  for (var i = 0; i < xs.length - 1; i++) {
    if (xs[i + 1] - xs[i] < 0.4) { continue; }
    out += DRAW.dimH(X(ox + xs[i]), X(ox + xs[i + 1]), Y(oy) - 15, fmt(xs[i + 1] - xs[i], 2));
  }
  for (var j = 0; j < ys.length - 1; j++) {
    if (ys[j + 1] - ys[j] < 0.4) { continue; }
    out += DRAW.dimV(Y(oy + ys[j]), Y(oy + ys[j + 1]), X(ox + W) + 17, fmt(ys[j + 1] - ys[j], 2));
  }
  out += DRAW.dimH(X(ox), X(ox + W), Y(oy) - 34, fmt(W, 2) + " m");
  out += DRAW.dimV(Y(oy), Y(oy + D), X(ox + W) + 36, fmt(D, 2) + " m");
  return out;
}


/* ==================== isometric interior views ====================
 * A dollhouse axonometric built from the same room layout the plans use.
 * Walls are cut down so the interior stays visible, furniture is extruded
 * into solids, and every face is shaded by orientation. This is a true
 * projected 3D view, not a photorealistic render: there is no renderer,
 * no lighting model and no materials.
 */

var ISO_COS = 0.86602540378, ISO_SIN = 0.5;
var WALL_H = 1.25, PART_H = 1.10;

/* palette: [top, right, front] per solid kind */
var ISO_MAT = {
  floor:    ["#e9e5dd", "#d9d4ca", "#cfc9be"],
  wall:     ["#dfe3e0", "#c3cac6", "#aeb6b1"],
  part:     ["#e7ebe8", "#ced5d1", "#bcc4bf"],
  seat:     ["#b9c7c0", "#9dafa6", "#8a9e94"],
  soft:     ["#cdd8d2", "#b2c0b9", "#a0b0a8"],
  wood:     ["#c9b79c", "#b3a086", "#a08d74"],
  counter:  ["#cfd6d2", "#b4bdb8", "#a2aca7"],
  white:    ["#f2f4f3", "#dee3e1", "#ccd3d0"],
  green:    ["#a8c4b6", "#8fae9e", "#7d9d8c"],
  step:     ["#dcdfdc", "#c2c7c3", "#b0b6b1"]
};

function isoBox(x, y, z, w, d, h, kind) {
  return { x: x, y: y, z: z, w: w, d: d, h: h, kind: kind || "part" };
}

/* Wall segments for a level, with door openings cut out. */
function villaWalls(level, W, D) {
  var rooms = villaRooms(level, W, D), segs = [], t = WALL_INT;

  // external envelope, four runs
  segs.push({ x: 0, y: 0, w: W, d: WALL_EXT, h: WALL_H, kind: "wall" });
  segs.push({ x: 0, y: D - WALL_EXT, w: W, d: WALL_EXT, h: WALL_H, kind: "wall" });
  segs.push({ x: 0, y: 0, w: WALL_EXT, d: D, h: WALL_H, kind: "wall" });
  segs.push({ x: W - WALL_EXT, y: 0, w: WALL_EXT, d: D, h: WALL_H, kind: "wall" });

  // internal partitions from the room edges, de-duplicated
  var seen = {};
  function push(x, y, w, d) {
    var key = [f2(x), f2(y), f2(w), f2(d)].join("|");
    if (seen[key]) { return; }
    seen[key] = 1;
    segs.push({ x: x, y: y, w: w, d: d, h: PART_H, kind: "part", inner: true });
  }
  rooms.forEach(function (r) {
    if (r.y > 0.01) { push(r.x, r.y - t / 2, r.w, t); }
    if (r.y + r.h < D - 0.01) { push(r.x, r.y + r.h - t / 2, r.w, t); }
    if (r.x > 0.01) { push(r.x - t / 2, r.y, t, r.h); }
    if (r.x + r.w < W - 0.01) { push(r.x + r.w - t / 2, r.y, t, r.h); }
  });

  // door openings, as rectangles to subtract
  var holes = [];
  rooms.forEach(function (r) {
    if (!r.door) { return; }
    var pt = edgePoint(r, r.door.side, r.door.at, DOOR_W);
    holes.push(pt.horiz
      ? { x: pt.x, y: pt.y - 0.2, w: DOOR_W, d: 0.4 }
      : { x: pt.x - 0.2, y: pt.y, w: 0.4, d: DOOR_W });
  });

  // split each segment around any opening that crosses it
  var out = [];
  segs.forEach(function (s) {
    var pieces = [s];
    holes.forEach(function (ho) {
      var next = [];
      pieces.forEach(function (pc) {
        var horiz = pc.w >= pc.d;
        var overlap = !(ho.x >= pc.x + pc.w || ho.x + ho.w <= pc.x ||
                        ho.y >= pc.y + pc.d || ho.y + ho.d <= pc.y);
        if (!overlap) { next.push(pc); return; }
        if (horiz) {
          if (ho.x > pc.x + 0.02) { next.push({ x: pc.x, y: pc.y, w: ho.x - pc.x, d: pc.d, h: pc.h, kind: pc.kind }); }
          var rx = ho.x + ho.w;
          if (rx < pc.x + pc.w - 0.02) { next.push({ x: rx, y: pc.y, w: pc.x + pc.w - rx, d: pc.d, h: pc.h, kind: pc.kind }); }
        } else {
          if (ho.y > pc.y + 0.02) { next.push({ x: pc.x, y: pc.y, w: pc.w, d: ho.y - pc.y, h: pc.h, kind: pc.kind }); }
          var ry = ho.y + ho.d;
          if (ry < pc.y + pc.d - 0.02) { next.push({ x: pc.x, y: ry, w: pc.w, d: pc.y + pc.d - ry, h: pc.h, kind: pc.kind }); }
        }
      });
      pieces = next;
    });
    out = out.concat(pieces);
  });
  return out.map(function (s) { return isoBox(s.x, s.y, 0, s.w, s.d, s.h, s.kind); });
}

/* Furniture as solids, mirroring the plan symbols. */
/* ---------------- ceiling design (shared by the RCP and the 3D) ----------
 * A flat soffit with a downlight in the middle is what a contractor builds
 * when nobody designed the ceiling. A designed one steps: a dropped band
 * round the perimeter, a slot left open at its inner edge, and an LED strip
 * hidden in the slot washing the upper surface. That concealed line is the
 * single clearest signal in a photograph that somebody designed the room.
 *
 * Returns, per room, the rectangles in metres and the fittings, so the
 * reflected ceiling plan and the renderer describe one ceiling.
 */
function ceilingScheme(level, W, D, ceilH) {
  var out = [];
  villaRooms(level, W, D).forEach(function (r) {
    var span = Math.min(r.w, r.h);
    // service rooms get a plain soffit; it is not worth dropping a 2.8 m WC
    var designed = span >= 2.9 && r.type !== "wc" && r.type !== "stair";
    var band = Math.min(0.70, Math.max(0.40, span * 0.11));   // dropped band
    var slot = 0.10;                                          // open cove slot
    var drop = (r.type === "majlis" || r.type === "living") ? 0.28 : 0.22;
    var e = {
      key: r.key, type: r.type, ar: r.ar, en: r.en,
      x: r.x, y: r.y, w: r.w, h: r.h,
      designed: designed, ceilH: ceilH,
      band: band, slot: slot, drop: drop,
      soffit: ceilH - drop,            // underside of the dropped band
      fittings: []
    };
    // downlights sit in the dropped band, spaced along its centre line
    if (designed) {
      var mid = band / 2;
      var per = 1.9;                                     // spacing on centre
      var nx = Math.max(2, Math.round((r.w - 2 * band) / per));
      var ny = Math.max(2, Math.round((r.h - 2 * band) / per));
      var i;
      for (i = 0; i <= nx; i++) {
        var px = r.x + band + (r.w - 2 * band) * i / nx;
        e.fittings.push({ t: "dl", x: px, y: r.y + mid });
        e.fittings.push({ t: "dl", x: px, y: r.y + r.h - mid });
      }
      for (i = 1; i < ny; i++) {
        var py = r.y + band + (r.h - 2 * band) * i / ny;
        e.fittings.push({ t: "dl", x: r.x + mid, y: py });
        e.fittings.push({ t: "dl", x: r.x + r.w - mid, y: py });
      }
    } else {
      e.fittings.push({ t: "dl", x: r.x + r.w / 2, y: r.y + r.h / 2 });
    }
    out.push(e);
  });
  return out;
}

/* ---------------- feature walls ------------------------------------------
 * Every wall painted the same white is a shell, not an interior. A designer
 * gives each room one wall that carries the scheme: slatted timber behind a
 * bed or a majlis run, stone behind the television. One per room, on the
 * wall the room is actually looked at from.
 */
// Which wall a bedroom's headboard stands against, and the frame that puts it
// there. The bed used to be pinned to the north wall of every room. In all
// four bedrooms of a 500 m2 plot that wall carries either a window or the
// door - you cannot put a headboard across either - and it is never the wall
// the feature panel lands on, so the slat wall ended up facing an empty floor
// while the bed sat under a window. Both now follow the same rule, the one
// free wall, so the panel is behind the bed where a headboard wall belongs.
//
// Furniture is laid out in a local frame: u runs along the headboard wall, v
// away from it, with the bed at v = 0. `rect` maps a local box to the room
// and `pt` a local point, swapping the extents for the rotated walls.
function bedFrame(r) {
  var busy = {};
  (r.win || []).forEach(function (w) { busy[w.side] = true; });
  if (r.door) { busy[r.door.side] = true; }
  var head = null, bestRun = 0;
  ["n", "s", "w", "e"].forEach(function (side) {
    if (busy[side]) { return; }
    var run = (side === "n" || side === "s") ? r.w : r.h;
    if (run > bestRun) { bestRun = run; head = side; }
  });
  if (!head) { head = "n"; }                 // no free wall: leave it as it was
  var flip = (head === "n" || head === "s");
  return {
    side: head,
    LW: flip ? r.w : r.h,                    // along the headboard wall
    LD: flip ? r.h : r.w,                    // away from it
    rect: function (u, v, uw, vh) {
      if (head === "n") { return [u, v, uw, vh]; }
      if (head === "s") { return [r.w - u - uw, r.h - v - vh, uw, vh]; }
      if (head === "w") { return [v, u, vh, uw]; }
      return [r.w - v - vh, u, vh, uw];
    },
    pt: function (u, v) {
      if (head === "n") { return [u, v]; }
      if (head === "s") { return [r.w - u, r.h - v]; }
      if (head === "w") { return [v, u]; }
      return [r.w - v, u];
    }
  };
}

function featureWalls(level, W, D, ceilH) {
  var out = [];
  villaRooms(level, W, D).forEach(function (r) {
    var kind = null;
    if (r.type === "majlis" || r.type === "bed_master" || r.type === "bed" ||
        r.type === "dining") { kind = "slat"; }
    else if (r.type === "living") { kind = "stone"; }
    if (!kind) { return; }

    // Put the panel on a wall that is free and that the room is actually
    // looked at. Hardcoding a side put the majlis panel behind the camera,
    // which is a wall nobody sees: pick the longest side carrying neither a
    // window nor the door instead.
    var busy = {};
    (r.win || []).forEach(function (w) { busy[w.side] = true; });
    if (r.door) { busy[r.door.side] = true; }
    var best = null, bestRun = 0;
    ["n", "s", "w", "e"].forEach(function (side) {
      if (busy[side]) { return; }
      var run = (side === "n" || side === "s") ? r.w : r.h;
      if (run > bestRun) { bestRun = run; best = side; }
    });
    if (!best) { return; }

    var t = 0.04, inset = 0.30, top = Math.min(ceilH - 0.32, 2.55);
    var o = { key: r.key, kind: kind, code: kind === "slat" ? "FW-01" : "FW-02",
              side: best, z0: 0.10, z1: top };
    if (best === "n")      { o.x = r.x + inset;       o.y = r.y;             o.w = r.w - 2 * inset; o.d = t; }
    else if (best === "s") { o.x = r.x + inset;       o.y = r.y + r.h - t;   o.w = r.w - 2 * inset; o.d = t; }
    else if (best === "w") { o.x = r.x;               o.y = r.y + inset;     o.w = t;               o.d = r.h - 2 * inset; }
    else                   { o.x = r.x + r.w - t;     o.y = r.y + inset;     o.w = t;               o.d = r.h - 2 * inset; }
    if (Math.max(o.w, o.d) < 1.2) { return; }      // too narrow to read
    out.push(o);
  });
  return out;
}

function villaFurnitureSolids(level, W, D) {
  var out = [];
  villaRooms(level, W, D).forEach(function (r) {
    var pad = 0.12, w = r.w, d = r.h, ox = r.x, oy = r.y;
    function B(x, y, z, bw, bd, bh, k) { out.push(isoBox(ox + x, oy + y, z, bw, bd, bh, k)); }

    if (r.type === "majlis") {
      var sd = Math.min(0.80, w * 0.2, d * 0.2);
      B(pad, pad, 0, w - 2 * pad, sd, 0.42, "seat");
      B(pad, pad, 0, w - 2 * pad, 0.16, 0.78, "seat");
      B(pad, pad + sd, 0, sd, d - 2 * pad - sd, 0.42, "seat");
      B(pad, pad + sd, 0, 0.16, d - 2 * pad - sd, 0.78, "seat");
      B(w - pad - sd, pad + sd, 0, sd, d - 2 * pad - sd, 0.42, "seat");
      B(w - pad - 0.16, pad + sd, 0, 0.16, d - 2 * pad - sd, 0.78, "seat");
      var rw = Math.max(0.5, w - 2 * (pad + sd) - 0.3), rh = Math.max(0.5, d - 2 * pad - sd - 0.5);
      B((w - rw) / 2, pad + sd + 0.25, 0, rw, rh, 0.02, "green");
      var tw = Math.min(1.1, rw * 0.55), th = Math.min(0.55, rh * 0.32);
      B((w - tw) / 2, pad + sd + 0.25 + (rh - th) / 2, 0, tw, th, 0.40, "wood");

    } else if (r.type === "living") {
      var big = w * d >= 28;
      var sofaD = Math.min(0.95, d * 0.2);
      var sofaW = Math.max(1.9, Math.min(big ? 3.0 : 2.4, w - 2 * pad - 0.4));
      var sx = (w - sofaW) / 2, sy = d - pad - sofaD;
      var ctw = Math.max(0.8, Math.min(big ? 1.5 : 1.1, w * 0.30));
      var cth = Math.max(0.45, Math.min(big ? 0.80 : 0.55, d * 0.13));
      var ctx = (w - ctw) / 2, cty = sy - cth - (big ? 0.60 : 0.35);
      if (big) {
        var rgw = Math.min(w - 2 * pad - 0.2, sofaW + 2.6);
        var rgh = Math.min(d * 0.46, sofaD + cth + 2.0);
        B((w - rgw) / 2, sy + sofaD - rgh, 0, rgw, rgh, 0.02, "green");
      }
      B(sx, sy, 0, sofaW, sofaD, 0.42, "soft");
      B(sx, sy + sofaD - 0.18, 0, sofaW, 0.18, 0.80, "soft");
      B(sx, sy, 0, 0.18, sofaD, 0.60, "soft");
      B(sx + sofaW - 0.18, sy, 0, 0.18, sofaD, 0.60, "soft");
      var tvW = Math.max(1.4, Math.min(big ? 2.6 : 1.8, w * 0.5));
      B((w - tvW) / 2, pad, 0, tvW, Math.min(0.5, d * 0.1), 0.50, "wood");
      B((w - tvW) / 2 + tvW * 0.2, pad + 0.06, 0.50, tvW * 0.6, 0.06, 0.62, "step");
      var ac = Math.min(0.85, w * 0.18);
      if (big) {
        var ay = cty + cth / 2 - ac / 2;
        B(ctx - 0.55 - ac, ay, 0, ac, ac, 0.45, "soft");
        B(ctx + ctw + 0.55, ay, 0, ac, ac, 0.45, "soft");
      } else if (w > 3.2) {
        B(pad, d * 0.45, 0, ac, ac, 0.45, "soft");
      }
      B(ctx, cty, 0, ctw, cth, 0.40, "wood");

    } else if (r.type === "dining") {
      var dtW = Math.min(1.10, w - 2 * pad - 0.9), dtH = Math.min(2.20, d * 0.44);
      var dtx = (w - dtW) / 2, dty = (d - dtH) / 2;
      B(dtx, dty, 0, dtW, dtH, 0.75, "wood");
      var ch = 0.32, cg = 0.09, perSide = Math.max(2, Math.min(4, Math.floor(dtH / 0.70)));
      for (var q = 0; q < perSide; q++) {
        var cy2 = dty + dtH * (q + 0.5) / perSide - ch / 2;
        B(dtx - cg - ch, cy2, 0, ch, ch, 0.45, "wood");
        B(dtx - cg - ch, cy2, 0, ch, 0.06, 0.88, "wood");
        B(dtx + dtW + cg, cy2, 0, ch, ch, 0.45, "wood");
        B(dtx + dtW + cg, cy2 + ch - 0.06, 0, ch, 0.06, 0.88, "wood");
      }
      B(dtx + dtW / 2 - ch / 2, dty - cg - ch, 0, ch, ch, 0.45, "wood");
      B(dtx + dtW / 2 - ch / 2, dty + dtH + cg, 0, ch, ch, 0.45, "wood");
      var sbW = Math.min(1.6, w * 0.42);
      B((w - sbW) / 2, pad, 0, sbW, Math.min(0.45, d * 0.09), 0.85, "wood");

    } else if (r.type === "kitchen") {
      var c = Math.min(0.62, w * 0.26, d * 0.22);
      B(pad, pad, 0, w - 2 * pad, c, 0.90, "counter");
      B(pad, pad + c, 0, c, d * 0.5, 0.90, "counter");
      B(pad, pad + c + d * 0.5, 0, c, Math.min(0.7, d * 0.16), 1.80, "white");
      var chair = 0.30, gap = 0.08;
      var dw = Math.min(1.0, w - c - 2 * pad - 0.3), dh = Math.min(0.70, d * 0.18);
      if (dw > 0.55 && dh > 0.38 && dh + 2 * (chair + gap) < d - 2 * pad - c) {
        var dx = pad + c + (w - 2 * pad - c - dw) / 2, dy = d - pad - chair - gap - dh;
        B(dx, dy, 0, dw, dh, 0.75, "wood");
        for (var q = 0; q < 4; q++) {
          var ax = dx + dw * (q < 2 ? 0.28 : 0.72) - 0.16;
          var ay = (q % 2) ? dy + dh + gap : dy - gap - chair;
          if (ay >= pad && ay + chair <= d - pad) {
            B(ax, ay, 0, 0.32, chair, 0.45, "wood");
            B(ax, ay + (q % 2 ? chair - 0.06 : 0), 0, 0.32, 0.06, 0.88, "wood");
          }
        }
      }

    } else if (r.type === "bed_master" || r.type === "bed") {
      var isM = r.type === "bed_master";
      // same local frame as the plan, so the model and the drawing agree
      var bf = bedFrame(r), LW = bf.LW, LD = bf.LD;
      function BB(u, v, z, uw, vh, bh2, k) {
        var q = bf.rect(u, v, uw, vh);
        B(q[0], q[1], z, q[2], q[3], bh2, k);
      }
      var bw = Math.min(isM ? 1.8 : 1.2, LW * 0.5), bh = Math.min(2.0, LD * 0.48);
      var bx = (LW - bw) / 2, by = pad + 0.06;
      BB(bx, by, 0, bw, bh, 0.50, "soft");
      BB(bx, by, 0.50, bw, bh * 0.20, 0.12, "white");
      BB(bx, by - 0.08, 0, bw, 0.08, 0.95, "wood");
      var nt = Math.min(0.45, (LW - bw) / 2 - pad - 0.04);
      if (nt > 0.22) { BB(bx - nt - 0.05, by, 0, nt, nt, 0.50, "wood"); BB(bx + bw + 0.05, by, 0, nt, nt, 0.50, "wood"); }
      var bigBed = LW * LD >= 26;
      var ww = Math.max(1.6, Math.min(bigBed ? 3.6 : 2.0, LW - 2 * pad));
      var wd = Math.min(0.65, LD * 0.15);
      if (bigBed) {
        var brw = Math.min(LW - 2 * pad - 0.2, bw + 2.2), brh = Math.min(LD * 0.42, bh + 1.0);
        BB((LW - brw) / 2, by - 0.25, 0, brw, brh, 0.02, "green");
      }
      BB((LW - ww) / 2, LD - pad - wd, 0, ww, wd, 2.00, "wood");
      if (bigBed) { BB(pad, LD * 0.52, 0, 0.8, 0.8, 0.45, "soft"); }
      else if (!isM && LW > 2.8) { var dk = Math.min(1.0, LW * 0.35); BB(pad, LD * 0.52, 0, dk, Math.min(0.55, LD * 0.13), 0.75, "wood"); }

    } else if (r.type === "bath" || r.type === "wc") {
      var bs = Math.min(0.40, w * 0.26, d * 0.2);
      B(pad, pad, 0.55, bs * 1.5, bs, 0.30, "white");
      var ty = pad + bs + 0.28;
      B(pad, ty, 0, bs * 0.95, bs * 0.36, 0.78, "white");
      B(pad, ty + bs * 0.36, 0, bs * 0.95, bs * 0.85, 0.42, "white");
      if (r.type === "bath") {
        var sh = Math.min(0.95, w - 2 * pad - bs * 1.6 - 0.1, d * 0.38);
        if (sh > 0.5) { B(w - pad - sh, d - pad - sh, 0, sh, sh, 0.06, "white"); }
      }

    } else if (r.type === "stair") {
      var run = Math.min(d - 2 * pad, 3.4), fl = Math.min(1.1, w * 0.4), steps = 9;
      var sx2 = pad + 0.08, sy2 = (d - run) / 2, rise = PART_H / steps, tread = run / steps;
      for (var i = 0; i < steps; i++) {
        B(sx2, sy2 + run - (i + 1) * tread, 0, fl, tread, rise * (i + 1), "step");
      }

    } else if (r.type === "entry") {
      var cw = Math.min(1.1, w * 0.45);
      B((w - cw) / 2, d - pad - 0.36, 0, cw, 0.36, 0.85, "wood");
      var rw2 = Math.min(1.4, w * 0.5), rh2 = Math.min(0.9, d * 0.3);
      B((w - rw2) / 2, d * 0.3, 0, rw2, rh2, 0.02, "green");
    }
  });
  return out;
}

/* ---------------- the isometric renderer ---------------- */
function isoSize(g) {
  var W = g.bw, D = g.bd;
  return { w: (W + D) * ISO_COS + 3.0, h: (W + D) * ISO_SIN + 2.6 + 2.4 };
}

/* Painter order for axis-aligned boxes under an isometric view from (+x,+y,+z).
 * A centre-of-box key gets long thin runs wrong: a partition whose centre sits
 * far forward is painted over the furniture standing behind it. Instead sort
 * topologically on the only relation that actually holds — A is in front of B
 * when A clears B entirely on an axis — and fall back to the centre key for
 * any cycle so the result is always a total order. */
function isoOrder(boxes) {
  var n = boxes.length, after = [], indeg = new Array(n);
  for (var i = 0; i < n; i++) { after.push([]); indeg[i] = 0; }
  function inFront(a, b) {
    return a.x >= b.x + b.w - 0.001 || a.y >= b.y + b.d - 0.001 || a.z >= b.z + b.h - 0.001;
  }
  for (var i2 = 0; i2 < n; i2++) {
    for (var j = 0; j < n; j++) {
      if (i2 === j) { continue; }
      // j in front of i, and i not also in front of j (that would be a tie)
      if (inFront(boxes[j], boxes[i2]) && !inFront(boxes[i2], boxes[j])) {
        after[i2].push(j); indeg[j]++;
      }
    }
  }
  function key(b) { return (b.x + b.w / 2) + (b.y + b.d / 2) + b.z * 0.01; }
  var ready = [], done = [], usedFlag = new Array(n);
  for (var k = 0; k < n; k++) { if (!indeg[k]) { ready.push(k); } }
  while (done.length < n) {
    if (!ready.length) {
      // cycle: release the farthest remaining box by centre key
      var best = -1;
      for (var c = 0; c < n; c++) {
        if (usedFlag[c]) { continue; }
        if (best < 0 || key(boxes[c]) < key(boxes[best])) { best = c; }
      }
      if (best < 0) { break; }
      ready.push(best);
    }
    ready.sort(function (a, b) { return key(boxes[a]) - key(boxes[b]); });
    var cur = ready.shift();
    if (usedFlag[cur]) { continue; }
    usedFlag[cur] = 1;
    done.push(boxes[cur]);
    after[cur].forEach(function (nx) {
      if (--indeg[nx] === 0 && !usedFlag[nx]) { ready.push(nx); }
    });
  }
  return done;
}

function drawIso(m, level) {
  var g = m.g, W = g.bw, D = g.bd;
  var ox = D * ISO_COS + 1.5, oy = 2.6;

  function P(x, y, z) {
    return f2(m.X(ox + (x - y) * ISO_COS)) + "," + f2(m.Y(oy + (x + y) * ISO_SIN - z));
  }
  function face(pts, fill, op) {
    return '<polygon points="' + pts + '" fill="' + fill + '"' +
      (op < 1 ? ' fill-opacity="' + op + '"' : "") + ' stroke="' + INK +
      '" stroke-width="0.35" stroke-opacity="' + (op < 1 ? 0.55 : 1) +
      '" stroke-linejoin="round"/>';
  }
  function solid(b) {
    var mat = ISO_MAT[b.kind] || ISO_MAT.part;
    /* Anything taller than the cut walls would hide the room behind it in a
     * dollhouse view, so wardrobes and the fridge are drawn translucent. */
    var op = b.h > 1.4 ? 0.5 : 1;
    var x0 = b.x, y0 = b.y, x1 = b.x + b.w, y1 = b.y + b.d, z0 = b.z, z1 = b.z + b.h, s = "";
    // far faces first, then top
    s += face([P(x1, y0, z0), P(x1, y1, z0), P(x1, y1, z1), P(x1, y0, z1)].join(" "), mat[1], op);
    s += face([P(x0, y1, z0), P(x1, y1, z0), P(x1, y1, z1), P(x0, y1, z1)].join(" "), mat[2], op);
    s += face([P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1)].join(" "), mat[0], op);
    return s;
  }

  var out = "";
  // ground slab
  out += solid(isoBox(-0.1, -0.1, -0.16, W + 0.2, D + 0.2, 0.16, "floor"));

  var all = villaWalls(level, W, D).filter(function (b) {
    // drop the two walls nearest the viewer so the interior stays open
    return !(b.kind === "wall" && (b.y > D - WALL_EXT - 0.01 || b.x > W - WALL_EXT - 0.01));
  });
  /* The two remaining external walls sit behind everything by construction.
   * A painter sort keyed on the box centre puts these long runs late and
   * paints them over the furniture standing against them, so they are drawn
   * up front as a backdrop and kept out of the sort. */
  var backdrop = [], walls = [];
  all.forEach(function (b) { (b.kind === "wall" ? backdrop : walls).push(b); });
  backdrop.sort(function (a, b) { return (a.x + a.y) - (b.x + b.y); });
  backdrop.forEach(function (b) { out += solid(b); });

  var items = walls.concat(villaFurnitureSolids(level, W, D));
  isoOrder(items).forEach(function (b) { out += solid(b); });

  // room names floating over the floor
  villaRooms(level, W, D).forEach(function (r) {
    var cx = r.x + r.w / 2, cy = r.y + r.d === undefined ? 0 : r.y + r.h / 2;
    var pt = P(cx, cy, PART_H + 0.55).split(",");
    out += DRAW.tx(Number(pt[0]), Number(pt[1]), t(r.ar, r.en),
      { size: 8, anchor: "middle", mono: false, weight: 500, rtl: true, fill: INK });
  });
  return out;
}

function buildSheet(key) {
  var W = 1160, H = 800, TB = 92, pad = 44, top = 40, bot = H - TB - 56;
  var g = geom(), meta = sheetMeta(key), spec = contentSize(key, g);
  var areaW = W - pad * 2 - 130, areaH = bot - top;
  var s = Math.min(areaW / spec.w, areaH / spec.h);
  var ox = pad + 40 + (areaW - spec.w * s) / 2, oy = top + (areaH - spec.h * s) / 2;
  var m = {
    g: g, s: s, W: W, H: H,
    X: function (v) { return ox + v * s; },
    Y: function (v) { return oy + v * s; },
    S: function (v) { return v * s; }
  };
  var den = Math.max(20, Math.round((spec.w * 1000) / (spec.w * s * 0.362) / 50) * 50);
  var body = ({
    site: bodySite, ground: function (mm) { return bodyPlan(mm, "ground"); },
    typical: function (mm) { return bodyPlan(mm, "typical"); },
    interior: function (mm) { return bodyInterior(mm, "ground"); },
    interior2: function (mm) { return bodyInterior(mm, "first"); },
    rcp: function (mm) { return bodyRcp(mm, "ground"); },
    rcp2: function (mm) { return bodyRcp(mm, "first"); },
    intelev: bodyIntElev,
    board: bodyBoard,
    finishes: bodyFinishes,
    iso: function (mm) { return bodyIso(mm, "ground"); },
    iso2: function (mm) { return bodyIso(mm, "first"); },
    elevation: bodyElevation, section: bodySection, parking: bodyParking, roof: bodyRoof
  }[key] || bodySite)(m);

  return '<svg viewBox="0 0 ' + W + " " + H + '" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="' + esc(meta[0]) + '">' +
    DRAW.rc(10, 10, W - 20, H - 20, { sw: 1.4 }) +
    DRAW.rc(18, 18, W - 36, H - 36, { sw: 0.6, stroke: THIN }) +
    (["finishes", "intelev", "board", "elevation", "section"].indexOf(key) >= 0
      ? "" : DRAW.northArrow(W - 96, 54)) +
    body +
    DRAW.legend(key, 34, H - TB - 150) +
    (key === "finishes" ? "" : DRAW.scaleBar(W - 300, H - TB - 34, den)) +
    DRAW.titleBlock(W, H, TB, meta, den) +
    DRAW.flags(key, W) +
    "</svg>";
}

/* ---------- A-101 site plan ---------- */
function bodySite(m) {
  var g = m.g, X = m.X, Y = m.Y, Sc = m.S, px = 4, py = 4;
  var bx = px + g.sbS, by = py + g.sbF, out = "";
  out += DRAW.rc(X(px), Y(py), Sc(g.pw), Sc(g.pd), { sw: 1.8 });
  out += DRAW.rc(X(bx), Y(by), Sc(g.bw), Sc(g.bd), { sw: 0.7, dash: "5 4", stroke: THIN });
  out += DRAW.rc(X(bx), Y(by), Sc(g.bw), Sc(g.bd), { sw: 1.4, fill: "#e7ebe9" });
  out += DRAW.tx(X(bx + g.bw / 2), Y(by + g.bd / 2) - 4, t("بصمة المبنى", "BUILDING FOOTPRINT"), { size: 9, anchor: "middle", weight: 500, rtl: true });
  out += DRAW.tx(X(bx + g.bw / 2), Y(by + g.bd / 2) + 10, fmt(g.footprint, 1) + " m²  ·  " + g.floors + t(" أدوار", " floors"), { size: 8.5, anchor: "middle", fill: THIN, rtl: true });
  out += DRAW.dimV(Y(py), Y(by), X(px) - 14, fmt(g.sbF) + " m", g.sbF < 3);
  out += DRAW.dimV(Y(by + g.bd), Y(py + g.pd), X(px) - 14, fmt(g.sbR) + " m", g.sbR < 2);
  out += DRAW.dimH(X(px), X(bx), Y(py + g.pd) + 16, fmt(g.sbS) + " m", g.sbS < 2);
  out += DRAW.dimH(X(px), X(px + g.pw), Y(py) - 22, fmt(g.pw) + " m");
  out += DRAW.dimV(Y(py), Y(py + g.pd), X(px + g.pw) + 30, fmt(g.pd) + " m");
  out += DRAW.ln(X(px) - 4, Y(py) - 8, X(px + g.pw) + 4, Y(py) - 8, 1.2, "10 5", THIN);
  out += DRAW.tx(X(px + g.pw / 2), Y(py) - 34, t("الشارع", "STREET"), { size: 8, anchor: "middle", fill: THIN, ls: "1px", rtl: true });
  out += DRAW.tx(X(px), Y(py + g.pd) + 38, t("مساحة الأرض", "PLOT AREA") + " " + fmt(g.plotArea, 0) + " m²   ·   " +
    t("نسبة التغطية", "COVERAGE") + " " + fmt(g.coverage, 2) + "   ·   FAR " + fmt(g.far, 2), { size: 8.5 });
  return out;
}

/* ---------- A-102 / A-103 floor plans ---------- */
function bodyPlan(m, level) {
  /* Villas get the designed layout with walls, openings and furniture; the
   * other building types still use the area slicer. */
  if (S.p.building_type === "villa") {
    var lv = level === "ground" ? "ground" : "first";
    return drawPlan(m, lv, { finishes: level === "interior" }) +
      DRAW.tx(m.X(planPad(m.g)), m.Y(planPad(m.g) + m.g.bd) + 42,
        (level === "ground" ? t("الدور الأرضي", "GROUND FLOOR") : t("الدور الأول", "FIRST FLOOR")) +
        "   ·   " + fmt(m.g.footprint, 1) + " m² " + t("مسطح الدور", "floor area"),
        { size: 8.5, rtl: true });
  }
  return bodyPlanGeneric(m, level);
}

function bodyPlanGeneric(m, level) {
  var g = m.g, X = m.X, Y = m.Y, Sc = m.S, ox = 4, oy = 4, wallT = 0.25, out = "";
  out += DRAW.rc(X(ox), Y(oy), Sc(g.bw), Sc(g.bd), { sw: 2.2 });
  out += DRAW.rc(X(ox + wallT), Y(oy + wallT), Sc(g.bw - 2 * wallT), Sc(g.bd - 2 * wallT), { sw: 0.7 });
  var ix = ox + wallT, iy = oy + wallT, iw = g.bw - 2 * wallT, ih = g.bd - 2 * wallT;
  var bt = S.p.building_type;
  var multiUnit = (bt === "apartment" || bt === "mixed") && level === "typical";
  var rooms = [];
  if (multiUnit) {
    var nu = unitsPerFloor(), horiz = iw >= ih;
    for (var u = 0; u < nu; u++) {
      var uw = horiz ? iw / nu : iw, uh = horiz ? ih : ih / nu;
      var ux = horiz ? ix + u * uw : ix, uy = horiz ? iy : iy + u * uh;
      rooms = rooms.concat(partition(unitProgram(u), ux, uy, uw, uh));
      if (u > 0) {
        out += horiz ? DRAW.ln(X(ux), Y(uy), X(ux), Y(uy + uh), 2)
                     : DRAW.ln(X(ux), Y(uy), X(ux + uw), Y(uy), 2);
      }
    }
  } else {
    rooms = partition(program(level), ix, iy, iw, ih);
  }
  rooms.forEach(function (r) {
    out += DRAW.rc(X(r.x), Y(r.y), Sc(r.w), Sc(r.h), { sw: 0.9 });
    var cw = Sc(r.w), ch = Sc(r.h), cx = X(r.x + r.w / 2), cy = Y(r.y + r.h / 2);
    var name = t(r.ar, r.en);
    if (cw > 46 && ch > 26) {
      out += DRAW.tx(cx, cy - 1, name, { size: Math.min(9.5, Math.max(7, cw / 9)), anchor: "middle", mono: false, weight: 500, rtl: true });
      out += DRAW.tx(cx, cy + 11, fmt(r.w * r.h, 1) + " m²", { size: 7.5, anchor: "middle", fill: THIN });
    } else if (cw > 24 && ch > 14) {
      out += DRAW.tx(cx, cy + 3, name.slice(0, 7), { size: 7, anchor: "middle", mono: false, rtl: true });
    }
    if (cw > 40) { out += DRAW.ln(X(r.x + r.w / 2 - 0.45), Y(r.y), X(r.x + r.w / 2 + 0.45), Y(r.y), 1.6, null, "#fff"); }
  });
  if (level === "ground") {
    out += DRAW.ln(X(ox + g.bw / 2 - 0.75), Y(oy + g.bd), X(ox + g.bw / 2 + 0.75), Y(oy + g.bd), 2.6, null, "#fff");
    out += DRAW.tx(X(ox + g.bw / 2), Y(oy + g.bd) + 26, t("المدخل الرئيسي", "MAIN ENTRANCE"), { size: 8, anchor: "middle", fill: THIN, rtl: true });
  }
  out += DRAW.dimH(X(ox), X(ox + g.bw), Y(oy) - 22, fmt(g.bw) + " m");
  out += DRAW.dimV(Y(oy), Y(oy + g.bd), X(ox + g.bw) + 26, fmt(g.bd) + " m");
  var label = level === "ground" ? t("الدور الأرضي", "GROUND FLOOR")
    : (multiUnit ? t("الدور المتكرر · " + unitsPerFloor() + " شقق/دور", "TYPICAL FLOOR · " + unitsPerFloor() + " units/floor")
                 : t("الدور المتكرر", "TYPICAL FLOOR"));
  out += DRAW.tx(X(ox), Y(oy + g.bd) + 40, label + "   ·   " + fmt(g.footprint, 1) + " m² " + t("مسطح الدور", "floor area"), { size: 8.5, rtl: true });
  return out;
}

/* ---------- A-106 / A-107 interior design and furniture layout ---------- */
function bodyInterior(m, level) {
  var g = m.g, out = "";
  if (S.p.building_type !== "villa") {
    return bodyPlanGeneric(m, "ground") +
      DRAW.tx(m.X(planPad(g)), m.Y(planPad(g) + g.bd) + 42,
        t("مخطط التصميم الداخلي متاح لنمط الفيلا في هذه النسخة.",
          "The interior layout is available for the villa type in this release."),
        { size: 8.5, rtl: true });
  }
  FF_USED = [];
  out += drawPlan(m, level, { finishes: true, tags: true });

  // furniture schedule: bubble on the plan, catalogue code, name, nominal size
  var x = m.W - 356, y = 120, rowH = 16.5;
  out += DRAW.rc(x - 12, y - 30, 346, 44 + FF_USED.length * rowH,
    { fill: "#fbfaf8", sw: 0.6, stroke: THIN });
  out += DRAW.tx(x, y - 16, t("جدول الفرش — مكتبة المكوّنات المعيارية",
    "FURNITURE SCHEDULE — STANDARD COMPONENT LIBRARY"), { size: 7.6, fill: THIN, ls: ".8px" });
  [[x + 22, t("الرمز", "CODE")], [x + 86, t("المكوّن", "COMPONENT")],
   [x + 246, t("المقاس الاسمي", "NOMINAL")]].forEach(function (c) {
    out += DRAW.tx(c[0], y - 3, c[1], { size: 6.4, fill: THIN, ls: ".5px" });
  });
  FF_USED.forEach(function (k, i) {
    var yy = y + 13 + i * rowH, f = FF[k];
    out += '<circle cx="' + f2(x + 7) + '" cy="' + f2(yy - 3) + '" r="6" fill="#fff" stroke="#0f6b54" stroke-width="0.7"/>';
    out += DRAW.tx(x + 7, yy, f[0], { size: 5.8, anchor: "middle", fill: "#0f6b54", weight: 600 });
    out += DRAW.tx(x + 22, yy, f[1], { size: 6.8, fill: "#0f6b54", weight: 600 });
    out += DRAW.tx(x + 86, yy, t(f[2], f[3]), { size: 7.4, mono: false, rtl: true });
    out += DRAW.tx(x + 246, yy, f[4], { size: 6.6, fill: THIN, rtl: true });
  });

  var lvAr = level === "ground" ? "الدور الأرضي" : "الدور الأول";
  var lvEn = level === "ground" ? "GROUND FLOOR" : "FIRST FLOOR";
  out += DRAW.tx(m.X(planPad(g)), m.Y(planPad(g) + g.bd) + 42,
    t("التصميم الداخلي والفرش · " + lvAr, "INTERIOR DESIGN AND FURNITURE · " + lvEn) +
    "   ·   " + t("الأثاث استرشادي غير مقيد", "furniture indicative, not binding"),
    { size: 8.5, rtl: true });
  return out;
}

/* ---------- A-108 room finishes schedule ---------- */
function bodyRcp(m, level) {
  /* Reflected ceiling plan: the ceiling seen as if mirrored on the floor.
   * It is the drawing an interior designer is judged on, because it is where
   * the ceiling steps, the concealed cove and every fitting are committed. */
  if (S.p.building_type !== "villa") {
    return DRAW.tx(m.W / 2, 300, t("مخطط السقف متاح لنمط الفيلا في هذه النسخة.",
      "The ceiling plan is available for the villa type in this release."),
      { size: 11, anchor: "middle", rtl: true });
  }
  var g = m.g, X = m.X, Y = m.Y, Sc = m.S, ox = planPad(g), oy = planPad(g), out = "";
  var lv = level === "ground" ? "ground" : "first";
  var scheme = ceilingScheme(lv, g.bw, g.bd, g.fh - slabThickness(g));

  out += DRAW.rc(X(ox), Y(oy), Sc(g.bw), Sc(g.bd), { fill: "#fff", sw: 0 });

  var biggest = null, bigArea = 0;
  scheme.forEach(function (c) {
    if (c.designed && c.w * c.h > bigArea) { bigArea = c.w * c.h; biggest = c.key; }
  });

  scheme.forEach(function (c) {
    var rx = X(ox + c.x), ry = Y(oy + c.y), rw = Sc(c.w), rh = Sc(c.h);
    out += DRAW.rc(rx, ry, rw, rh, { sw: Math.max(1.1, Sc(WALL_INT)), fill: "none" });
    if (c.designed) {
      var b = Sc(c.band), sl = Sc(c.slot);
      // inner edge of the dropped band
      out += DRAW.rc(rx + b, ry + b, rw - 2 * b, rh - 2 * b,
        { sw: 0.8, fill: "none" });
      // the open cove slot, hatched so it reads as a void not a line
      out += DRAW.rc(rx + b - sl, ry + b - sl, rw - 2 * (b - sl), rh - 2 * (b - sl),
        { sw: 0.5, fill: "none", dash: "3 2" });
      if (c.key === biggest) {
        out += DRAW.tx(rx + rw / 2, ry + b - sl - 4,
          "L-02  " + t("كوفة إنارة مخفية", "concealed LED cove"),
          { size: 5.5, anchor: "middle", rtl: true, fill: AMBER });
      }
    }
    c.fittings.forEach(function (f) {
      var fx = X(ox + f.x), fy = Y(oy + f.y);
      out += '<circle cx="' + fx.toFixed(1) + '" cy="' + fy.toFixed(1) +
             '" r="2.6" fill="none" stroke="' + INK + '" stroke-width="0.7"/>' +
             '<circle cx="' + fx.toFixed(1) + '" cy="' + fy.toFixed(1) +
             '" r="0.9" fill="' + INK + '"/>';
    });
    out += DRAW.tx(rx + rw / 2, ry + rh / 2 - 4, c.ar,
      { size: 6.5, anchor: "middle", rtl: true });
    out += DRAW.tx(rx + rw / 2, ry + rh / 2 + 6,
      (c.designed ? "+" + (c.ceilH - c.drop).toFixed(2) + " / +" + c.ceilH.toFixed(2)
                  : "+" + c.ceilH.toFixed(2)),
      { size: 5.5, anchor: "middle", mono: true });
  });

  // pendants over the low tables, which the RCP must also coordinate
  villaFurnitureSolids(lv, g.bw, g.bd).forEach(function (b) {
    if (b.kind !== "wood" || b.h > 0.8 || b.w < 0.55 || b.d < 0.4) { return; }
    var px = X(ox + b.x + b.w / 2), py = Y(oy + b.y + b.d / 2);
    out += '<circle cx="' + px.toFixed(1) + '" cy="' + py.toFixed(1) +
           '" r="5" fill="none" stroke="' + AMBER + '" stroke-width="0.9"/>' +
           '<path d="M' + (px - 7) + " " + py + "L" + (px + 7) + " " + py +
           "M" + px + " " + (py - 7) + "L" + px + " " + (py + 7) +
           '" stroke="' + AMBER + '" stroke-width="0.5"/>';
  });

  out += DRAW.rc(X(ox), Y(oy), Sc(g.bw), Sc(g.bd),
    { sw: Math.max(2, Sc(WALL_EXT)), fill: "none" });

  // legend
  var lx = X(ox), ly = Y(oy + g.bd) + 26;
  out += DRAW.tx(lx, ly, t("مفتاح الإنارة", "LIGHTING KEY"), { size: 7, weight: 600, rtl: true });
  var items = [
    ["dl", t("سبوت مدفون ٧ واط ٣٠٠٠ك", "Recessed downlight 7W 3000K"), "L-01"],
    ["cove", t("شريط LED مخفي ٩ واط/م ٣٠٠٠ك", "Concealed LED strip 9W/m 3000K"), "L-02"],
    ["pend", t("معلّقة فوق الطاولة", "Pendant over table"), "L-03"]
  ];
  items.forEach(function (it, i) {
    var yy = ly + 13 + i * 11, sx = lx + 7;
    if (it[0] === "dl") {
      out += '<circle cx="' + sx + '" cy="' + (yy - 2) + '" r="2.6" fill="none" stroke="' + INK + '" stroke-width="0.7"/>' +
             '<circle cx="' + sx + '" cy="' + (yy - 2) + '" r="0.9" fill="' + INK + '"/>';
    } else if (it[0] === "cove") {
      out += '<path d="M' + (sx - 4) + " " + (yy - 2) + "L" + (sx + 4) + " " + (yy - 2) +
             '" stroke="' + AMBER + '" stroke-width="1" stroke-dasharray="3 2"/>';
    } else {
      out += '<circle cx="' + sx + '" cy="' + (yy - 2) + '" r="3.4" fill="none" stroke="' + AMBER + '" stroke-width="0.9"/>';
    }
    out += DRAW.tx(lx + 16, yy, it[2] + "  " + it[1], { size: 6, rtl: true });
  });
  out += DRAW.tx(lx, ly + 13 + items.length * 11 + 8,
    t("المناسيب من وجه البلاط النهائي. تُثبّت مواقع الوحدات على الطبيعة قبل التنفيذ.",
      "Levels from finished floor. Fitting positions to be set out on site before installation."),
    { size: 5.5, rtl: true });
  return out;
}

function bodyIntElev(m) {
  /* Internal elevations. A plan says where things sit; an elevation says what
   * a wall actually looks like - how high the joinery runs, where the feature
   * panel stops, what the finish is. Without them the contractor guesses. */
  if (S.p.building_type !== "villa") {
    return DRAW.tx(m.W / 2, 300, t("الواجهات الداخلية متاحة لنمط الفيلا في هذه النسخة.",
      "Internal elevations are available for the villa type in this release."),
      { size: 11, anchor: "middle", rtl: true });
  }
  var g = m.g, W = m.W, out = "";
  var ceilH = g.fh - slabThickness(g);
  var picks = [];
  ["ground", "first"].forEach(function (lv) {
    var feats = featureWalls(lv, g.bw, g.bd, ceilH);
    var byKey = {};
    feats.forEach(function (f) { byKey[f.key] = f; });
    villaRooms(lv, g.bw, g.bd).forEach(function (r) {
      if (!byKey[r.key]) { return; }
      picks.push({ r: r, f: byKey[r.key], lv: lv });
    });
  });
  picks = picks.slice(0, 4);
  if (!picks.length) {
    return DRAW.tx(W / 2, 300, t("لا توجد جدران مميزة في هذا التوزيع.",
      "This layout has no feature walls."), { size: 11, anchor: "middle", rtl: true });
  }

  var cols = 2, cw = (W - 120) / cols, chH = 250;
  picks.forEach(function (pk, i) {
    var cx = 60 + (i % cols) * cw, cy = 120 + Math.floor(i / cols) * chH;
    var runM = (pk.f.side === "n" || pk.f.side === "s") ? pk.r.w : pk.r.h;
    var sc = Math.min((cw - 90) / runM, 150 / ceilH);
    var ew = runM * sc, eh = ceilH * sc, bx = cx + 40, by = cy + 30;

    // the wall, floor line and ceiling line
    out += DRAW.rc(bx, by, ew, eh, { sw: 1.3, fill: "#fff" });
    out += DRAW.ln(bx - 18, by + eh, bx + ew + 18, by + eh, 1.8);

    // the dropped ceiling band and its cove slot, seen in section at the top
    var dropPx = pk.r.type === "majlis" || pk.r.type === "living" ? 0.28 : 0.22;
    out += DRAW.rc(bx, by, ew, dropPx * sc, { sw: 0.7, fill: "#f3f1ec" });
    out += DRAW.tx(bx + ew + 6, by - 2, "+" + ceilH.toFixed(2),
      { size: 5.5, mono: true });
    out += DRAW.tx(bx + ew + 6, by + dropPx * sc + 8,
      "+" + (ceilH - dropPx).toFixed(2), { size: 5.5, mono: true });

    // the feature panel itself
    var fz0 = pk.f.z0 * sc, fz1 = pk.f.z1 * sc;
    var px0 = bx + (ew - ew * 0.86) / 2, pw = ew * 0.86;
    out += DRAW.rc(px0, by + eh - fz1, pw, fz1 - fz0,
      { sw: 1.0, fill: pk.f.kind === "slat" ? "#efe8dc" : "#eceae6" });
    if (pk.f.kind === "slat") {
      var n = Math.max(6, Math.round(pw / 7));
      for (var k = 1; k < n; k++) {
        var sx = px0 + pw * k / n;
        out += DRAW.ln(sx, by + eh - fz1, sx, by + eh - fz0, 0.45, null, THIN);
      }
    } else {
      var rows = Math.max(3, Math.round((fz1 - fz0) / 16));
      for (var q = 1; q < rows; q++) {
        var sy = by + eh - fz1 + (fz1 - fz0) * q / rows;
        out += DRAW.ln(px0, sy, px0 + pw, sy, 0.45, null, THIN);
      }
    }
    out += DRAW.tx(px0 + pw / 2, by + eh - fz1 - 6,
      pk.f.code + "  " + (pk.f.kind === "slat"
        ? t("كسوة شرائح خشبية", "Timber slat cladding")
        : t("كسوة حجرية", "Stone cladding")),
      { size: 5.5, anchor: "middle", rtl: true, fill: AMBER });

    // skirting, which every elevation carries
    out += DRAW.rc(bx, by + eh - 0.09 * sc, ew, 0.09 * sc, { sw: 0.5, fill: "#f6f5f2" });

    // overall dimension under the wall
    out += DRAW.dimH(bx, bx + ew, by + eh + 22, runM.toFixed(2) + " m");

    out += DRAW.tx(bx, cy + 18,
      pk.r.ar + " — " + t("الواجهة الداخلية", "internal elevation") + " " +
      ({ n: "A", s: "B", w: "C", e: "D" }[pk.f.side]),
      { size: 7.5, weight: 600, rtl: true });
  });

  out += DRAW.tx(60, 120 + Math.ceil(picks.length / cols) * chH + 6,
    t("المناسيب من وجه البلاط النهائي. الأبعاد بالمتر. تُراجع المقاسات على الطبيعة قبل التصنيع.",
      "Levels from finished floor. Dimensions in metres. Verify on site before fabrication."),
    { size: 6, rtl: true });
  return out;
}

/* The scheme. A designer does not pick a colour per room; they set a palette
 * with a hierarchy - a dominant neutral, a secondary, a grounding dark, one
 * accent - and every room is a different proportion of the same few. The hex
 * values here are the same ones the renderer uses, so the board is not a
 * decorative illustration: it is what gets built. */
var SCHEME = {
  name_ar: "نجد المعاصر", name_en: "Contemporary Najd",
  note_ar: "لوحة محايدة دافئة مستمدة من الحجر الجيري والطين النجدي، مع خشب البلوط ولمسة زيتونية.",
  note_en: "A warm neutral palette drawn from Najdi limestone and mud render, with oak and one olive accent.",
  items: [
    ["MT-01", "#edeae3", "دهان جدران مطفي", "Matt wall paint", "الأسطح السائدة", "Dominant surfaces"],
    ["MT-02", "#d8d2c6", "بورسلين مقاس كبير ٨٠×٨٠", "Large-format porcelain 800x800", "الأرضيات", "Floors"],
    ["MT-03", "#a98f6a", "خشب بلوط طبيعي", "Natural oak", "الشرائح والأثاث", "Slats and joinery"],
    ["MT-04", "#6f5a3e", "خشب داكن", "Dark timber", "القواعد والأطر", "Plinths and frames"],
    ["MT-05", "#3f5049", "قماش زيتوني", "Olive upholstery", "جلسة المجلس", "Majlis seating"],
    ["MT-06", "#8a6b4a", "جلد بني فاتح", "Tan leather", "الوسائد المميزة", "Accent cushions"],
    ["MT-07", "#cfc8ba", "حجر جيري مشطوف", "Honed limestone", "الجدار المميز", "Feature wall"],
    ["MT-08", "#b9a173", "نحاس مصقول", "Brushed brass", "الإكسسوارات والإنارة", "Ironmongery and lighting"]
  ]
};

function bodyBoard(m) {
  var W = m.W, out = "", sc = SCHEME;
  out += DRAW.tx(60, 96, t("لوحة الخامات والتشطيبات", "MATERIAL AND FINISH BOARD"),
    { size: 11, weight: 600, rtl: true });
  out += DRAW.tx(60, 116, sc.name_ar + "  ·  " + sc.name_en, { size: 8, rtl: true, fill: AMBER });
  out += DRAW.tx(60, 134, t(sc.note_ar, sc.note_en), { size: 6.5, rtl: true, fill: THIN });

  var cols = 4, sw = (W - 140) / cols, sh = 150;
  sc.items.forEach(function (it, i) {
    var x = 60 + (i % cols) * sw, y = 170 + Math.floor(i / cols) * sh;
    out += DRAW.rc(x, y, sw - 26, 86, { fill: it[1], sw: 0.6 });
    out += DRAW.tx(x, y + 102, it[0], { size: 7.5, weight: 600, mono: true, fill: AMBER });
    out += DRAW.tx(x, y + 115, t(it[2], it[3]), { size: 6.5, rtl: true });
    out += DRAW.tx(x, y + 127, t(it[4], it[5]), { size: 6, rtl: true, fill: THIN });
    out += DRAW.tx(x, y + 139, it[1].toUpperCase(), { size: 5.5, mono: true, fill: THIN });
  });

  var fy = 170 + Math.ceil(sc.items.length / cols) * sh + 10;
  out += DRAW.tx(60, fy, t("تخصيص الخامة حسب الغرفة", "MATERIAL ALLOCATION BY ROOM"),
    { size: 8.5, weight: 600, rtl: true });
  var alloc = [
    ["مجلس", "Majlis", "MT-02 / MT-01 / MT-03 / MT-05"],
    ["صالة معيشة", "Family living", "MT-02 / MT-01 / MT-07 / MT-06"],
    ["صالة طعام", "Dining", "MT-02 / MT-01 / MT-03"],
    ["مطبخ", "Kitchen", "MT-02 / MT-01 / MT-08"],
    ["غرف النوم", "Bedrooms", "MT-02 / MT-01 / MT-03 / MT-06"],
    ["الحمامات", "Bathrooms", "MT-02 / MT-07 / MT-08"]
  ];
  alloc.forEach(function (a, i) {
    var yy = fy + 18 + i * 13;
    out += DRAW.tx(60, yy, t(a[0], a[1]), { size: 6.5, rtl: true });
    out += DRAW.tx(300, yy, a[2], { size: 6.5, mono: true, fill: THIN });
  });
  out += DRAW.tx(60, fy + 18 + alloc.length * 13 + 14,
    t("تُعتمد العينات الفعلية من المورّد قبل التوريد. الألوان المعروضة تقريبية وتختلف باختلاف الشاشة والإضاءة.",
      "Physical samples to be approved from the supplier before order. Colours shown are indicative and vary with screen and lighting."),
    { size: 5.5, rtl: true });
  return out;
}

function bodyFinishes(m) {
  var g = m.g, out = "", W = m.W;
  if (S.p.building_type !== "villa") {
    return DRAW.tx(W / 2, 300, t("جدول التشطيبات متاح لنمط الفيلا في هذه النسخة.",
      "The finishes schedule is available for the villa type in this release."),
      { size: 11, anchor: "middle", mono: false, rtl: true });
  }
  var rows = [];
  [["ground", "الدور الأرضي", "Ground floor"], ["first", "الدور الأول", "First floor"]].forEach(function (lv) {
    rows.push({ head: true, ar: lv[1], en: lv[2] });
    villaRooms(lv[0], g.bw, g.bd).forEach(function (r) {
      var f = FINISH[r.type];
      if (f) { rows.push({ room: r, f: f }); }
    });
  });

  var x0 = 52, x1 = W - 52, y = 74, rowH = 25.5;
  var cols = [x0 + 8, x0 + 152, x0 + 205, x0 + 455, x0 + 715];
  out += DRAW.tx(x0, y - 22, t("جدول تشطيبات الغرف", "ROOM FINISHES SCHEDULE"),
    { size: 10, fill: INK, weight: 600, ls: "1px" });
  out += DRAW.tx(x0 + 210, y - 22, t("مستخرج من مخرجات وكيل التصميم الداخلي",
    "derived from the interior design agent"), { size: 7.6, fill: THIN, mono: false, rtl: true });

  // header
  out += DRAW.rc(x0, y - 14, x1 - x0, 22, { fill: "#f2f0ec", sw: 0.6, stroke: THIN });
  [[cols[0], t("الفراغ", "SPACE")], [cols[1], t("الرمز", "CODE")], [cols[2], t("الأرضيات", "FLOOR")],
   [cols[3], t("الجدران", "WALLS")], [cols[4], t("الأسقف", "CEILING")]].forEach(function (c) {
    out += DRAW.tx(c[0], y + 1, c[1], { size: 7.4, fill: THIN, ls: ".6px" });
  });
  y += 14;

  rows.forEach(function (r) {
    if (r.head) {
      out += DRAW.rc(x0, y, x1 - x0, 19, { fill: "#eef2f0", sw: 0.5, stroke: THIN });
      out += DRAW.tx(cols[0], y + 13, t(r.ar, r.en), { size: 8, mono: false, weight: 600, rtl: true, fill: "#0f6b54" });
      y += 19;
      return;
    }
    out += DRAW.rc(x0, y, x1 - x0, rowH, { fill: "none", sw: 0.4, stroke: "#e2e0da" });
    out += DRAW.tx(cols[0], y + 16, t(r.room.ar, r.room.en), { size: 8, mono: false, weight: 500, rtl: true });
    out += DRAW.tx(cols[1], y + 16, r.f[0], { size: 7.6, fill: "#0f6b54", weight: 600 });
    out += DRAW.tx(cols[2], y + 16, t(r.f[1], r.f[2]), { size: 7.4, mono: false, rtl: true });
    out += DRAW.tx(cols[3], y + 16, t(r.f[3], r.f[4]), { size: 7.4, mono: false, rtl: true });
    out += DRAW.tx(cols[4], y + 16, t(r.f[5], r.f[6]), { size: 7.4, mono: false, rtl: true });
    y += rowH;
  });

  out += DRAW.tx(x0, y + 24, t(
    "التشطيبات مقترحات نوعية وليست مواصفات فنية أو أسماء تجارية — تُعتمد من المصمم قبل التنفيذ.",
    "Finishes are generic proposals, not technical specifications or brand selections — the designer signs them off before construction."),
    { size: 7.8, mono: false, rtl: true, fill: THIN });
  return out;
}

/* ---------- A-109 / A-110 isometric interior views ---------- */
function bodyIso(m, level) {
  var g = m.g;
  if (S.p.building_type !== "villa") {
    return DRAW.tx(m.W / 2, 300, t("المنظور المجسم متاح لنمط الفيلا في هذه النسخة.",
      "The axonometric view is available for the villa type in this release."),
      { size: 11, anchor: "middle", mono: false, rtl: true });
  }
  var lvAr = level === "ground" ? "الدور الأرضي" : "الدور الأول";
  var lvEn = level === "ground" ? "GROUND FLOOR" : "FIRST FLOOR";
  return drawIso(m, level) +
    DRAW.tx(52, m.H - 175, t("منظور مجسم مقطوع · " + lvAr, "CUTAWAY AXONOMETRIC · " + lvEn),
      { size: 9, rtl: true }) +
    DRAW.tx(52, m.H - 160, t("الجدران مخفّضة لإظهار الفراغ الداخلي · الأثاث استرشادي",
      "walls cut down to reveal the interior · furniture indicative"),
      { size: 7.6, fill: THIN, mono: false, rtl: true });
}

/* ---------- A-201 front elevation ---------- */
function bodyElevation(m) {
  var g = m.g, X = m.X, Y = m.Y, Sc = m.S, ox = 4, base = 4 + g.height, top = base - g.height, out = "";
  out += DRAW.rc(X(ox), Y(top), Sc(g.bw), Sc(g.height), { sw: 1.6 });
  out += DRAW.ln(X(ox) - 30, Y(base), X(ox + g.bw) + 30, Y(base), 2.4);
  for (var i = 0; i < 14; i++) {
    var gx = X(ox) - 26 + i * (Sc(g.bw) + 52) / 14;
    out += DRAW.ln(gx, Y(base), gx - 7, Y(base) + 8, 0.6, null, THIN);
  }
  var nWin = Math.max(2, Math.min(6, Math.round(g.bw / 3.6)));
  for (var fl = 0; fl < g.floors; fl++) {
    var fy = base - (fl + 1) * g.fh;
    out += DRAW.ln(X(ox), Y(fy), X(ox + g.bw), Y(fy), 0.7, "5 4", THIN);
    out += DRAW.tx(X(ox + g.bw) + 8, Y(fy) + 3, "+" + fmt(fl === 0 ? 0 : fl * g.fh, 2), { size: 7.5, fill: THIN });
    for (var w = 0; w < nWin; w++) {
      var step = g.bw / nWin, wx = ox + w * step + step / 2 - 0.7;
      if (fl === 0 && w === Math.floor(nWin / 2)) {
        out += DRAW.rc(X(wx - 0.35), Y(base - 2.4), Sc(2.1), Sc(2.4), { sw: 1.1, fill: "#e7ebe9" });
      } else {
        out += DRAW.rc(X(wx), Y(fy + g.fh - 2.4), Sc(1.4), Sc(1.5), { sw: 1, fill: "#dfe4e1" });
        out += DRAW.ln(X(wx + 0.7), Y(fy + g.fh - 2.4), X(wx + 0.7), Y(fy + g.fh - 0.9), 0.6);
      }
    }
  }
  out += DRAW.ln(X(ox) - 2, Y(top + 1), X(ox + g.bw) + 2, Y(top + 1), 1.1, null, THIN);
  out += DRAW.dimV(Y(top), Y(base), X(ox) - 22, fmt(g.height) + " m", g.height > 18);
  out += DRAW.dimH(X(ox), X(ox + g.bw), Y(top) - 20, fmt(g.bw) + " m");
  out += DRAW.tx(X(ox), Y(base) + 34, t("الواجهة الأمامية", "FRONT ELEVATION") + "   ·   " + g.floors + t(" أدوار × ", " floors × ") + fmt(g.fh, 2) + " m", { size: 8.5, rtl: true });
  return out;
}

/* ---------- A-301 section A-A ---------- */
function bodySection(m) {
  var g = m.g, X = m.X, Y = m.Y, Sc = m.S, ox = 4, base = 4 + g.height, top = base - g.height, slab = slabThickness(g), out = "";
  out += DRAW.rc(X(ox - 0.5), Y(base), Sc(g.bw + 1), Sc(1.2), { sw: 1.8, fill: "#d9ded9" });
  out += DRAW.ln(X(ox) - 30, Y(base), X(ox + g.bw) + 30, Y(base), 1.2, "8 4", THIN);
  for (var fl = 0; fl < g.floors; fl++) {
    var fBot = base - fl * g.fh, fTop = fBot - g.fh;
    out += DRAW.rc(X(ox), Y(fBot - slab), Sc(g.bw), Sc(slab), { sw: 0.8, fill: "#c9d0cb" });
    out += DRAW.ln(X(ox), Y(fBot), X(ox), Y(fTop), 1.8);
    out += DRAW.ln(X(ox + g.bw), Y(fBot), X(ox + g.bw), Y(fTop), 1.8);
    out += DRAW.tx(X(ox + g.bw / 2), Y(fBot - g.fh / 2), t("دور " + (fl + 1), "Level " + (fl + 1)), { size: 9, anchor: "middle", mono: false, fill: THIN, rtl: true });
    out += DRAW.dimV(Y(fTop), Y(fBot - slab), X(ox) - 20, fmt(g.fh - slab, 2));
    for (var k = 0; k < 6; k++) {
      var sx = ox + 0.6 + k * 0.42, sy = fBot - (k + 1) * (g.fh / 6);
      out += DRAW.ln(X(sx), Y(sy + g.fh / 6), X(sx), Y(sy), 0.6, null, THIN);
      out += DRAW.ln(X(sx), Y(sy), X(sx + 0.42), Y(sy), 0.6, null, THIN);
    }
  }
  out += DRAW.rc(X(ox), Y(top - slab), Sc(g.bw), Sc(slab), { sw: 0.9, fill: "#c9d0cb" });
  out += DRAW.rc(X(ox), Y(top - slab - 0.9), Sc(0.25), Sc(0.9), { sw: 0.9, fill: "#dfe4e1" });
  out += DRAW.rc(X(ox + g.bw - 0.25), Y(top - slab - 0.9), Sc(0.25), Sc(0.9), { sw: 0.9, fill: "#dfe4e1" });
  out += DRAW.dimV(Y(top - slab - 0.9), Y(base), X(ox + g.bw) + 26, fmt(g.height) + " m", g.height > 18);
  out += DRAW.tx(X(ox), Y(base) + 40, t("مقطع رأسي أ-أ", "SECTION A-A") + "   ·   " + t("سماكة البلاطة", "slab") + " " + fmt(slab, 2) + " m   ·   " + t("منسوب التأسيس", "footing") + " -1.20 m", { size: 8.5, rtl: true });
  return out;
}

/* ---------- A-104 parking layout ----------
 * Bays are 2.50 × 5.00 m. A yard strip deep enough (>= 5.0 m) takes 90° bays;
 * shallower strips (>= 2.5 m) take parallel bays, so realistic Saudi setbacks
 * (3 m front / 2 m side) still produce a drawn layout. */
function bodyParking(m) {
  var g = m.g, X = m.X, Y = m.Y, Sc = m.S, px = 4, py = 4;
  var bx = px + g.sbS, by = py + g.sbF, bayW = 2.5, bayD = 5.0, out = "";
  out += DRAW.rc(X(px), Y(py), Sc(g.pw), Sc(g.pd), { sw: 1.8 });
  out += DRAW.rc(X(bx), Y(by), Sc(g.bw), Sc(g.bd), { sw: 1.2, fill: "#eef1ef" });
  out += DRAW.tx(X(bx + g.bw / 2), Y(by + g.bd / 2), t("المبنى", "BUILDING"), { size: 9, anchor: "middle", fill: THIN, ls: "1px", rtl: true });

  var want = Math.max(0, g.parking), placed = 0, parallelUsed = false;
  var strips = [
    { x: px, y: py + 0.15, len: g.pw, depth: g.sbF, axis: "h", grow: 1 },
    { x: px + 0.15, y: py + g.sbF, len: g.pd - g.sbF - g.sbR, depth: g.sbS, axis: "v", grow: 1 },
    { x: px + g.pw - 0.15, y: py + g.sbF, len: g.pd - g.sbF - g.sbR, depth: g.sbS, axis: "v", grow: -1 },
    { x: px, y: py + g.pd - 0.15, len: g.pw, depth: g.sbR, axis: "h", grow: -1 }
  ];
  strips.forEach(function (sp) {
    if (placed >= want || sp.depth < bayW - 0.05 || sp.len < bayW) { return; }
    var perp = sp.depth >= bayD - 0.05;
    var along = perp ? bayW : bayD, deep = perp ? bayD : bayW;
    if (!perp) { parallelUsed = true; }
    var cap = Math.floor(sp.len / along);
    for (var i = 0; i < cap && placed < want; i++, placed++) {
      var bx0, by0, bw0, bh0;
      if (sp.axis === "h") {
        bw0 = along; bh0 = deep;
        bx0 = sp.x + i * along;
        by0 = sp.grow > 0 ? sp.y : sp.y - deep;
      } else {
        bw0 = deep; bh0 = along;
        by0 = sp.y + i * along;
        bx0 = sp.grow > 0 ? sp.x : sp.x - deep;
      }
      out += DRAW.rc(X(bx0), Y(by0), Sc(bw0), Sc(bh0), { sw: 0.8, fill: "#f6f7f6" });
      out += DRAW.tx(X(bx0 + bw0 / 2), Y(by0 + bh0 / 2) + 3, String(placed + 1),
        { size: Math.min(7.5, Math.max(5.5, Sc(bw0) / 4)), anchor: "middle", fill: THIN });
    }
  });

  out += DRAW.ln(X(px), Y(py + g.sbF - 0.3), X(px + g.pw), Y(py + g.sbF - 0.3), 0.8, "7 5", THIN);
  out += DRAW.tx(X(px + g.pw / 2), Y(py + g.sbF - 0.9), t("مسار الحركة", "DRIVE AISLE"), { size: 7.5, anchor: "middle", fill: THIN, rtl: true });
  out += DRAW.tx(X(px), Y(py + g.pd) + 30,
    t("المواقف المطلوبة", "REQUIRED") + " " + g.units + "   ·   " + t("المدخلة", "ENTERED") + " " + want + "   ·   " +
    t("المرسومة داخل الأرض", "PLOTTED ON SITE") + " " + placed + "   ·   " + t("مقاس الموقف", "BAY") + " 2.50 × 5.00 m" +
    (parallelUsed ? "   ·   " + t("مواقف موازية حيث لا يسمح عمق الارتداد", "parallel bays where setback depth is limited") : ""),
    { size: 8.5, rtl: true });
  if (want - placed > 0) {
    out += DRAW.tx(X(px), Y(py + g.pd) + 46,
      "▲ " + t((want - placed) + " موقفًا لا يمكن استيعابها داخل الارتدادات الحالية", (want - placed) + " bay(s) cannot fit within the current setbacks"),
      { size: 8.5, fill: RED, mono: false, rtl: true });
  }
  return out;
}

/* ---------- A-105 roof plan ---------- */
function bodyRoof(m) {
  var g = m.g, X = m.X, Y = m.Y, Sc = m.S, ox = 4, oy = 4, pt = 0.25, out = "";
  out += DRAW.rc(X(ox), Y(oy), Sc(g.bw), Sc(g.bd), { sw: 2.2 });
  out += DRAW.rc(X(ox + pt), Y(oy + pt), Sc(g.bw - 2 * pt), Sc(g.bd - 2 * pt), { sw: 0.8 });
  var sw2 = Math.min(3.2, g.bw * 0.3), sd = Math.min(4, g.bd * 0.3);
  out += DRAW.rc(X(ox + 1), Y(oy + 1), Sc(sw2), Sc(sd), { sw: 1.1, fill: "#eef1ef" });
  out += DRAW.tx(X(ox + 1 + sw2 / 2), Y(oy + 1 + sd / 2), t("مخرج الدرج", "STAIR"), { size: 8, anchor: "middle", mono: false, rtl: true });
  for (var i = 0; i < 2; i++) {
    var tx0 = ox + g.bw - 3.2, ty0 = oy + 1 + i * 2.4;
    out += DRAW.rc(X(tx0), Y(ty0), Sc(2.2), Sc(1.8), { sw: 1, fill: "#e7ebe9" });
    out += DRAW.tx(X(tx0 + 1.1), Y(ty0 + 1.05), t("خزان", "TANK"), { size: 7, anchor: "middle", rtl: true });
  }
  var acN = Math.max(2, Math.min(8, g.floors * 2));
  for (var a = 0; a < acN; a++) {
    var axp = ox + 1.4 + (a % 4) * 2.2, ayp = oy + g.bd - 2.6 - Math.floor(a / 4) * 1.9;
    out += DRAW.rc(X(axp), Y(ayp), Sc(1.4), Sc(1.1), { sw: 0.7, fill: "#f2f4f3" });
  }
  out += DRAW.tx(X(ox + 1.4), Y(oy + g.bd - 3.0), t("وحدات تكييف", "A/C UNITS"), { size: 7.5, fill: THIN, rtl: true });
  for (var k = 0; k < 2; k++) {
    var yy = oy + g.bd * (k ? 0.72 : 0.34);
    out += DRAW.ln(X(ox + g.bw * 0.25), Y(yy), X(ox + g.bw * 0.75), Y(yy), 0.7, "6 4", THIN);
    out += DRAW.tx(X(ox + g.bw * 0.5), Y(yy) - 4, t("ميل ١٪", "SLOPE 1%"), { size: 7.5, anchor: "middle", fill: THIN, rtl: true });
    out += '<circle cx="' + f2(X(ox + g.bw * 0.78)) + '" cy="' + f2(Y(yy)) + '" r="4" fill="none" stroke="' + INK + '" stroke-width="0.8"/>';
  }
  out += DRAW.dimH(X(ox), X(ox + g.bw), Y(oy) - 22, fmt(g.bw) + " m");
  out += DRAW.dimV(Y(oy), Y(oy + g.bd), X(ox + g.bw) + 26, fmt(g.bd) + " m");
  out += DRAW.tx(X(ox), Y(oy + g.bd) + 36, t("مخطط السطح", "ROOF PLAN") + "   ·   " + t("جدار حماية", "parapet") + " 0.90 m   ·   " + fmt(g.footprint, 1) + " m²", { size: 8.5, rtl: true });
  return out;
}

/* ============================ reference data ============================ */

var PERMIT_DOCS = [
  ["title_deed", "صك الملكية الإلكتروني", "Electronic title deed"],
  ["survey_report", "الرفع المساحي / تقرير المساح", "Survey report"],
  ["soil_report", "تقرير فحص التربة", "Soil investigation report"],
  ["architectural_drawings", "المخططات المعمارية", "Architectural drawings"],
  ["structural_drawings", "المخططات الإنشائية", "Structural drawings"],
  ["mep_drawings", "مخططات الكهروميكانيك", "MEP drawings"],
  ["energy_compliance", "متطلبات كفاءة الطاقة", "Energy efficiency compliance"],
  ["civil_defense_requirements", "متطلبات الدفاع المدني", "Civil Defense requirements"],
  ["engineering_office_contract", "عقد مكتب هندسي مرخص", "Licensed engineering office contract"],
  ["contractor_classification", "تصنيف المقاول (إن وجد)", "Contractor classification (if applicable)"]
];

var SOURCES = [
  ["كود البناء السعودي — الإصدارات الرسمية", "Saudi Building Code — official editions", "اللجنة الوطنية لكود البناء السعودي", "P0", true],
  ["اشتراطات البناء البلدية (بلدي)", "Municipal building requirements (Balady)", "وزارة الشؤون البلدية والقروية والإسكان", "P0", true],
  ["متطلبات السلامة والوقاية", "Fire and life safety requirements", "المديرية العامة للدفاع المدني", "P0", true],
  ["مخططات التنظيم والاستخدام", "Zoning and land-use plans", "الأمانات والبلديات", "P0", true],
  ["كود ترشيد الطاقة للمباني", "Building energy conservation code", "اللجنة الوطنية لكود البناء السعودي", "P1", true],
  ["متطلبات توصيل الخدمات الكهربائية", "Electrical connection requirements", "الشركة السعودية للكهرباء", "P1", true],
  ["متطلبات المياه والصرف الصحي", "Water and sewage requirements", "المؤسسة العامة للمياه", "P1", true],
  ["أدلة إرشادية ومسودات تحت التشاور", "Guidance notes and drafts under consultation", "جهات متعددة", "P2", false]
];

/* ============================ panels ============================ */

function fieldGroups() {
  var p = S.p;
  function n(name, label) { return { name: name, label: label, kind: "number", value: p[name] }; }
  function x(name, label) { return { name: name, label: label, kind: "text", value: p[name] }; }
  function sel(name, label, opts) { return { name: name, label: label, kind: "select", value: p[name], options: opts }; }
  return [
    { title: t("هوية المشروع", "PROJECT IDENTITY"), fields: [
      x("project_name", t("اسم المشروع", "Project name")),
      x("city", t("المدينة", "City")),
      x("office", t("المكتب الهندسي", "Engineering office")),
      sel("land_use", t("استخدام الأرض", "Land use"), [
        ["residential", t("سكني", "Residential")], ["commercial", t("تجاري", "Commercial")],
        ["mixed", t("مختلط", "Mixed use")], ["industrial", t("صناعي", "Industrial")]]),
      sel("building_type", t("نوع المبنى", "Building type"), [
        ["villa", t("فيلا / مسكن خاص", "Villa / single family")],
        ["apartment", t("عمارة سكنية", "Apartment building")],
        ["commercial", t("تجاري / معارض", "Commercial / retail")],
        ["mixed", t("مختلط", "Mixed use")],
        ["industrial", t("صناعي / مستودع", "Industrial / warehouse")]])
    ] },
    { title: t("الأرض والارتدادات", "PLOT & SETBACKS"), fields: [
      n("plot_w", t("عرض الأرض (م)", "Plot width (m)")),
      n("plot_d", t("عمق الأرض (م)", "Plot depth (m)")),
      n("sb_f", t("الارتداد الأمامي (م)", "Front setback (m)")),
      n("sb_s", t("الارتداد الجانبي (م)", "Side setback (m)")),
      n("sb_r", t("الارتداد الخلفي (م)", "Rear setback (m)"))
    ] },
    { title: t("المبنى", "BUILDING"), fields: [
      n("floors", t("عدد الأدوار", "Floors")),
      n("floor_h", t("ارتفاع الدور (م)", "Floor height (m)")),
      n("units", t("عدد الوحدات", "Units")),
      n("parking", t("عدد المواقف", "Parking spaces"))
    ] }
  ];
}

function panelProject() {
  var g = geom();
  var html = '<div class="rowhead"><h2 class="section">' + t("بيانات المشروع", "Project Data") + "</h2>" +
    '<span class="derived" dir="ltr">' + fmt(g.plotArea, 0) + " m² · " + fmt(g.bw, 1) + "×" + fmt(g.bd, 1) +
    " m · " + g.floors + "F · FAR " + fmt(g.far, 2) + "</span></div>" +
    '<p class="hint">' + t("أدخل بيانات المبنى مرة واحدة. تُستخدم نفس البيانات لتوليد المخططات ثنائية الأبعاد، ولحساب المراجعة الأولية، ولمؤشر جاهزية الرخصة.",
      "Enter the building data once. The same record drives the 2D drawing generation, the preliminary code review, and the permit readiness index.") + "</p>" +
    '<div class="card">';
  fieldGroups().forEach(function (grp) {
    html += '<div class="fieldgroup"><div class="grouptitle">' + esc(grp.title) + '</div><div class="grid">';
    grp.fields.forEach(function (f) {
      html += "<label><span>" + esc(f.label) + "</span>";
      if (f.kind === "select") {
        html += '<select data-field="' + f.name + '">' + f.options.map(function (o) {
          return '<option value="' + esc(o[0]) + '"' + (String(f.value) === o[0] ? " selected" : "") + ">" + esc(o[1]) + "</option>";
        }).join("") + "</select>";
      } else {
        html += '<input data-field="' + f.name + '" type="' + f.kind + '"' +
          (f.kind === "number" ? ' step="any" min="0"' : "") + ' value="' + esc(f.value) + '">';
      }
      html += "</label>";
    });
    html += "</div></div>";
  });
  html += '<div class="formactions">' +
    '<button class="primary" data-go="drawings" type="button">' + t("توليد المخططات ثنائية الأبعاد", "Generate 2D drawings") + "</button>" +
    '<button class="secondary" data-go="review" type="button">' + t("تشغيل المراجعة الأولية", "Run preliminary review") + "</button>" +
    '<span class="actionhint">' + t("سبع لوحات: الموقع، الأرضي، المتكرر، الواجهة، المقطع، المواقف، السطح.",
      "Seven sheets: site, ground, typical, elevation, section, parking, roof.") + "</span></div></div>";
  return html;
}

function panelDrawings() {
  var g = geom(), failing = checks().filter(function (c) { return c.status === "fail"; });
  var html = '<div class="rowhead noprint"><h2 class="section">' + t("المخططات المولّدة", "Generated Drawings") + "</h2>" +
    '<button class="dark" id="print-sheet" type="button">' + t("طباعة / تصدير PDF", "Print / export PDF") + "</button></div>" +
    '<div class="sheettabs noprint">' + SHEETS.map(function (k) {
      return '<button class="sheettab' + (S.sheet === k ? " active" : "") + '" data-sheet="' + k + '" type="button">' + esc(sheetMeta(k)[0]) + "</button>";
    }).join("") + "</div>" +
    '<div class="sheetwrap">' + buildSheet(S.sheet) + "</div>" +
    '<div class="notes noprint">' +
      '<div class="note">' + t("مقاسات اللوحة مشتقة مباشرة من بيانات المشروع: بصمة " + fmt(g.footprint, 1) + " م² داخل أرض " + fmt(g.plotArea, 0) + " م².",
        "Sheet geometry is derived directly from the project record: a " + fmt(g.footprint, 1) + " m² footprint inside a " + fmt(g.plotArea, 0) + " m² plot.") + "</div>" +
      '<div class="note ' + (failing.length ? "fail" : "") + '">' + (failing.length
        ? t(failing.length + " تنبيه مطابقة (مسودة) معروض على اللوحات ذات الصلة.", failing.length + " draft compliance flag(s) are annotated on the relevant sheets.")
        : t("لا توجد تنبيهات مطابقة على قواعد المسودة الحالية.", "No compliance flags against the current draft rules.")) + "</div>" +
      '<div class="note warn">' + t("المخططات تخطيطية استرشادية: توزيع الفراغات آلي ويحتاج مراجعة معماري مرخص قبل أي استخدام.",
        "Drawings are indicative schematics: the space planning is automatic and needs licensed architect review before any use.") + "</div>" +
    "</div>";
  return html;
}

function panelReview() {
  var cs = checks(), counts = { pass: 0, fail: 0, needs_review: 0 };
  cs.forEach(function (c) { counts[c.status]++; });
  var sc = score();
  var labels = { pass: t("مستوفى مبدئيًا", "Preliminary pass"), fail: t("غير مستوفى", "Not met"), needs_review: t("يحتاج مراجعة", "Needs review") };
  var cards = [
    [t("النتيجة الأولية / ١٠٠", "Preliminary score / 100"), fmt(sc, 1), sc >= 80 ? PASS : sc >= 50 ? AMBER : RED],
    [t("مستوفى", "Passing"), counts.pass, PASS],
    [t("غير مستوفى", "Failing"), counts.fail, counts.fail ? RED : "#6b7a74"],
    [t("يحتاج مراجعة", "Needs review"), counts.needs_review, AMBER]
  ];
  return '<h2 class="section">' + t("المراجعة الأولية للمطابقة", "Preliminary Compliance Review") + "</h2>" +
    '<p class="hint">' + t("تُقاس معاملات المشروع مقابل قواعد تحقق مسودة (غير رسمية) مطابقة لمجموعة القواعد في النظام. القيم النهائية تؤخذ من الوثائق الرسمية فقط.",
      "Project parameters are measured against DRAFT (unofficial) verification rules mirroring the system rule set. Final values come from official documents only.") + "</p>" +
    '<div class="cards">' + cards.map(function (c) {
      return '<div class="metric"><div class="k">' + esc(c[0]) + '</div><div class="v" style="color:' + c[2] + '">' + esc(c[1]) + "</div></div>";
    }).join("") + "</div>" +
    '<div class="tablewrap"><table><thead><tr>' +
      "<th>" + t("الفحص", "Check") + "</th><th>" + t("التصنيف", "Category") + "</th>" +
      "<th>" + t("الحالة", "Status") + "</th><th>" + t("التفاصيل", "Detail") + "</th>" +
    "</tr></thead><tbody>" + cs.map(function (c) {
      return "<tr><td>" + esc(t(c.ar, c.en)) + '</td><td class="mono">' + esc(c.cat) + "</td>" +
        '<td class="st-' + c.status + '">' + esc(labels[c.status]) + "</td>" +
        '<td class="detail" dir="ltr">' + esc(c.detail) + "</td></tr>";
    }).join("") + "</tbody></table></div>" +
    '<p class="footnote">' + t("القيم المستخدمة في الفحص قيم مسودة للاختبار فقط، ولم يتم اعتمادها مقابل بنود الكود الرسمية.",
      "The values used in these checks are draft test values, not verified against official code clauses.") + "</p>";
}

function panelPermit() {
  var have = PERMIT_DOCS.filter(function (d) { return S.docs[d[0]]; }).length;
  var pct = Math.round(100 * have / PERMIT_DOCS.length);
  var missing = PERMIT_DOCS.filter(function (d) { return !S.docs[d[0]]; });
  return '<h2 class="section">' + t("مؤشر جاهزية رخصة البناء", "Building Permit Readiness") + "</h2>" +
    '<p class="hint">' + t("حدد المستندات المتوفرة للحصول على مؤشر جاهزية استرشادي وقائمة النواقص.",
      "Select the documents you have to get an indicative readiness index and a list of gaps.") + "</p>" +
    '<div class="permitgrid"><div class="card">' + PERMIT_DOCS.map(function (d) {
      return '<label class="checkrow"><input type="checkbox" data-doc="' + d[0] + '"' + (S.docs[d[0]] ? " checked" : "") +
        "><span>" + esc(t(d[1], d[2])) + "</span></label>";
    }).join("") + "</div>" +
    '<div class="scorepanel"><div class="k">' + t("مؤشر الجاهزية / ١٠٠", "Readiness index / 100") + "</div>" +
    '<div class="v">' + pct + '</div><div class="bar"><i style="width:' + pct + '%"></i></div>' +
    "<h4>" + t("المتطلبات الناقصة", "Missing requirements") + "</h4><ul>" +
    (missing.length ? missing.map(function (d) { return "<li>" + esc(t(d[1], d[2])) + "</li>"; }).join("")
                    : "<li>" + t("لا توجد نواقص", "No gaps") + "</li>") +
    "</ul></div></div>";
}

function panelAssistant() {
  var g = geom(), sug = [];
  function push(ar, en) { sug.push(t(ar, en)); }
  push("البصمة القابلة للبناء " + fmt(g.bw, 1) + " × " + fmt(g.bd, 1) + " م بعد تطبيق الارتدادات المدخلة.",
    "Buildable footprint is " + fmt(g.bw, 1) + " × " + fmt(g.bd, 1) + " m after applying the entered setbacks.");
  push("إجمالي المسطحات الاسترشادي " + fmt(g.gfa, 0) + " م² على " + g.floors + " أدوار، بمعامل بناء " + fmt(g.far, 2) + ".",
    "Indicative gross floor area is " + fmt(g.gfa, 0) + " m² over " + g.floors + " floors, at a floor area ratio of " + fmt(g.far, 2) + ".");
  if (g.coverage > 0.6) {
    push("نسبة التغطية " + fmt(g.coverage, 2) + " أعلى من حد المسودة ٠٫٦٠ — يمكن تقليصها بزيادة الارتداد الجانبي أو الخلفي.",
      "Coverage of " + fmt(g.coverage, 2) + " exceeds the 0.60 draft limit — increasing the side or rear setback would reduce it.");
  } else {
    push("نسبة التغطية " + fmt(g.coverage, 2) + " ضمن حد المسودة ٠٫٦٠.", "Coverage of " + fmt(g.coverage, 2) + " sits within the 0.60 draft limit.");
  }
  if (g.parking < g.units) {
    push("المواقف المدخلة أقل من عدد الوحدات — راجع اشتراطات المواقف للاستخدام المحدد لدى الأمانة.",
      "Entered parking is below the unit count — check the municipality's parking requirement for this land use.");
  }
  push("سعة المواقف داخل الارتداد الأمامي تقارب " + (g.sbF >= 5 ? Math.floor(g.pw / 2.5) : Math.floor(g.pw / 5)) + " موقفًا بمقاس ٢٫٥٠ × ٥٫٠٠ م.",
    "The front setback strip fits roughly " + (g.sbF >= 5 ? Math.floor(g.pw / 2.5) : Math.floor(g.pw / 5)) + " bays at 2.50 × 5.00 m.");
  push("ارتفاع المبنى الاسترشادي " + fmt(g.height, 1) + " م مع جدار حماية ١٫٠٠ م.",
    "Indicative building height is " + fmt(g.height, 1) + " m including a 1.00 m parapet.");

  var est = [
    [t("البصمة البنائية", "Footprint"), fmt(g.footprint, 1) + " m²"],
    [t("إجمالي المسطحات", "Gross floor area"), fmt(g.gfa, 0) + " m²"],
    [t("نسبة التغطية", "Coverage ratio"), fmt(g.coverage, 2)],
    [t("معامل البناء FAR", "Floor area ratio"), fmt(g.far, 2)]
  ];
  return '<h2 class="section">' + t("مساعد التصميم الاسترشادي", "Advisory Design Assistant") + "</h2>" +
    '<p class="hint">' + t("تقديرات وتوصيات مشتقة من هندسة الأرض والمعاملات المدخلة.",
      "Estimates and recommendations derived from the plot geometry and the entered parameters.") + "</p>" +
    '<div class="cards">' + est.map(function (e) {
      return '<div class="metric"><div class="k">' + esc(e[0]) + '</div><div class="v">' + esc(e[1]) + "</div></div>";
    }).join("") + "</div>" +
    '<div class="card">' + sug.map(function (s, i) {
      return '<div class="suggest"><span class="n">' + String(i + 1).padStart(2, "0") + "</span><span>" + esc(s) + "</span></div>";
    }).join("") + "</div>";
}

function panelSources() {
  return '<h2 class="section">' + t("المصادر التنظيمية", "Regulatory Sources") + "</h2>" +
    '<p class="hint">' + t("المصادر التي يتتبعها النظام. لا يتحول أي مصدر إلى قاعدة تحقق تلقائيًا — تتطلب مراجعة مهني مرخص.",
      "Sources tracked by the system. No source becomes a verification rule automatically — licensed professional review is required.") + "</p>" +
    '<div class="tablewrap"><table><thead><tr><th>' + t("المصدر", "Source") + "</th><th>" + t("الجهة", "Issuer") +
    "</th><th>" + t("الأولوية", "Priority") + "</th><th>" + t("ملزم", "Binding") + "</th></tr></thead><tbody>" +
    SOURCES.map(function (r) {
      return "<tr><td>" + esc(t(r[0], r[1])) + "</td><td>" + esc(r[2]) + '</td><td class="mono">' + esc(r[3]) +
        '</td><td class="' + (r[4] ? "st-pass" : "") + '">' + (r[4] ? t("نعم", "Yes") : t("لا", "No")) + "</td></tr>";
    }).join("") + "</tbody></table></div>";
}

/* ==================== Design by Alarrab (seven senior agents) ==================== */

/* The seven agents live on the server in app/agents/. The browser posts the
 * project record to /v1/design/alarrab and renders the package it gets back,
 * so the engineering logic has exactly one home. In demo mode the endpoint
 * answers unauthenticated; where AUTH_REQUIRED is on it returns 401/403 and
 * the panel asks for a token. */

var D = { status: "idle", data: null, error: "", token: "", sig: "" };

/* Signature of the inputs the agents actually read, so a package rendered
 * from stale project values can say so instead of looking current. */
function projSig() {
  var g = geom(), p = S.p;
  return [p.project_name, p.city, p.office, p.land_use, p.building_type,
    g.pw, g.pd, g.sbF, g.sbS, g.sbR, g.floors, g.fh, g.units, g.parking].join("|");
}

var SEV_LABEL = {
  high: ["حرج", "Critical"],
  medium: ["متوسط", "Medium"],
  low: ["منخفض", "Low"]
};

function sevClass(sev) {
  return sev === "high" ? "st-fail" : (sev === "medium" ? "st-needs_review" : "st-pass");
}

function runAlarrab() {
  var box = document.getElementById("alarrab-token");
  if (box && box.value.trim()) { D.token = box.value.trim(); }

  D.status = "running";
  D.error = "";
  render();

  var headers = { "Content-Type": "application/json" };
  if (D.token) { headers.Authorization = "Bearer " + D.token; }

  var g = geom(), p = S.p, sig = projSig();
  fetch(API_BASE + "/v1/design/alarrab", {
    method: "POST",
    headers: headers,
    body: JSON.stringify({
      project_name: p.project_name, city: p.city, office: p.office,
      land_use: p.land_use, building_type: p.building_type,
      plot_w: g.pw, plot_d: g.pd, sb_f: g.sbF, sb_s: g.sbS, sb_r: g.sbR,
      floors: g.floors, floor_h: g.fh, units: g.units, parking: g.parking
    })
  }).then(function (res) {
    if (res.status === 401 || res.status === 403) {
      D.status = "auth";
      D.error = t("يتطلب هذا الإجراء صلاحية design:use. أدخل رمز وصول صالحًا.",
        "This action requires the design:use permission. Enter a valid access token.");
      render();
      return null;
    }
    if (!res.ok) { throw new Error("HTTP " + res.status); }
    return res.json();
  }).then(function (data) {
    if (!data) { return; }
    D.data = data;
    D.sig = sig;
    D.status = "done";
    render();
  }).catch(function (err) {
    D.status = "error";
    D.error = t("تعذّر تشغيل الوكلاء: ", "Could not run the agents: ") + err.message;
    render();
  });
}

function alarrabMetrics(metrics) {
  return '<div class="tablewrap"><table><thead><tr><th>' + t("البند", "Item") + "</th><th>" +
    t("القيمة", "Value") + "</th><th>" + t("الأساس", "Basis") + "</th></tr></thead><tbody>" +
    metrics.map(function (m) {
      var unit = m.unit ? " " + m.unit : "";
      return "<tr><td>" + esc(t(m.key_ar, m.key_en)) + '</td><td class="mono">' +
        esc(m.value) + esc(unit) + '</td><td class="detail">' + esc(m.basis) + "</td></tr>";
    }).join("") + "</tbody></table></div>";
}

function alarrabList(title, items, cls) {
  if (!items || !items.length) { return ""; }
  return "<details class=\"agentfold\"><summary>" + esc(title) + " (" + items.length + ")</summary><ul class=\"" +
    (cls || "") + "\">" + items.map(function (i) {
      var extra = i.source ? ' <span class="src">— ' + esc(i.source) + "</span>" : "";
      return "<li>" + esc(t(i.ar, i.en)) + extra + "</li>";
    }).join("") + "</ul></details>";
}

function alarrabSchedule(agent) {
  var rows = agent.schedule || [];
  if (!rows.length) { return ""; }
  var head, body;

  if (agent.agent_id === "architecture") {
    head = [t("الفراغ", "Space"), t("المساحة", "Area"), t("لكل دور", "Per floor")];
    body = rows.map(function (r) {
      return "<tr><td>" + esc(t(r.ar, r.en)) + '</td><td class="mono">' + esc(r.area_m2) +
        ' m²</td><td class="mono">' + esc(r.per_floor_m2) + " m²</td></tr>";
    });
  } else if (agent.agent_id === "interior") {
    head = [t("الفراغ", "Space"), t("الأرضيات", "Floor"), t("الجدران", "Walls"), t("الأسقف", "Ceiling")];
    body = rows.map(function (r) {
      return "<tr><td>" + esc(t(r.ar, r.en)) + "</td><td>" + esc(t(r.floor_ar, r.floor_en)) +
        "</td><td>" + esc(t(r.wall_ar, r.wall_en)) + "</td><td>" + esc(t(r.ceiling_ar, r.ceiling_en)) + "</td></tr>";
    });
  } else if (agent.agent_id === "quantity") {
    head = [t("العنصر", "Element"), t("الكمية", "Quantity"), t("السعر", "Rate"), t("التكلفة", "Cost")];
    body = rows.map(function (r) {
      return "<tr><td>" + esc(t(r.ar, r.en)) + '</td><td class="mono">' + esc(r.quantity) +
        '</td><td class="mono">' + esc(r.rate_low) + "-" + esc(r.rate_high) +
        '</td><td class="mono">' + Number(r.cost_low).toLocaleString("en") + "-" +
        Number(r.cost_high).toLocaleString("en") + "</td></tr>";
    });
  } else if (agent.agent_id === "electrical") {
    head = [t("الفراغ", "Space"), t("شدة الإضاءة", "Illuminance")];
    body = rows.map(function (r) {
      return "<tr><td>" + esc(t(r.ar, r.en)) + '</td><td class="mono">' + esc(r.lux) + " lux</td></tr>";
    });
  } else if (agent.agent_id === "regulation") {
    head = [t("التخصص", "Discipline"), t("المرجع", "Code part"), t("الجهة", "Authority")];
    body = rows.map(function (r) {
      return "<tr><td>" + esc(t(r.discipline_ar, r.discipline_en)) + '</td><td class="mono">' +
        esc(r.code_part) + "</td><td>" + esc(t(r.authority_ar, r.authority_en)) + "</td></tr>";
    });
  } else {
    return "";
  }

  return "<details class=\"agentfold\"><summary>" + t("الجدول التفصيلي", "Detailed schedule") +
    " (" + rows.length + ")</summary><div class=\"tablewrap\"><table><thead><tr><th>" +
    head.join("</th><th>") + "</th></tr></thead><tbody>" + body.join("") + "</tbody></table></div></details>";
}

function alarrabCashflow(agent) {
  var rows = agent.cashflow || [];
  if (!rows.length) { return ""; }
  return "<details class=\"agentfold\"><summary>" + t("التدفق النقدي", "Cashflow") +
    " (" + rows.length + ")</summary><div class=\"tablewrap\"><table><thead><tr><th>" +
    [t("الفترة", "Period"), t("الأشهر", "Months"), t("الحصة", "Share"), t("من", "From"), t("إلى", "To")].join("</th><th>") +
    "</th></tr></thead><tbody>" + rows.map(function (r) {
      return "<tr><td>" + esc(t(r.period_ar, r.period_en)) + '</td><td class="mono">' + esc(r.months) +
        '</td><td class="mono">' + Math.round(r.share * 100) + '%</td><td class="mono">' +
        Number(r.low).toLocaleString("en") + '</td><td class="mono">' +
        Number(r.high).toLocaleString("en") + "</td></tr>";
    }).join("") + "</tbody></table></div></details>";
}

function alarrabAgent(agent, index) {
  var recs = agent.recommendations || [];
  return '<section class="agentcard">' +
    '<header class="agenthead"><span class="agentno">' + String(index + 1).padStart(2, "0") + "</span>" +
    "<div><h3>" + esc(t(agent.name_ar, agent.name_en)) + "</h3>" +
    '<p class="agentrole">' + esc(t(agent.role_ar, agent.role_en)) + "</p></div></header>" +
    '<p class="agentsum">' + esc(t(agent.summary_ar, agent.summary_en)) + "</p>" +
    alarrabMetrics(agent.metrics || []) +
    (recs.length ? '<div class="agentrecs">' + recs.map(function (r) {
      return '<div class="suggest"><span class="n ' + sevClass(r.priority) + '">' +
        esc(t(SEV_LABEL[r.priority][0], SEV_LABEL[r.priority][1])) + "</span><span>" +
        esc(t(r.ar, r.en)) + "</span></div>";
    }).join("") + "</div>" : "") +
    alarrabSchedule(agent) +
    alarrabCashflow(agent) +
    alarrabList(t("الافتراضات", "Assumptions"), agent.assumptions) +
    alarrabList(t("يحتاج تحقق", "Needs verification"), agent.verify) +
    "</section>";
}

function panelAlarrab() {
  var head = '<div class="rowhead"><h2 class="section">' + t("التصميم بواسطة العرّاب", "Design by Alarrab") +
    "</h2></div>" +
    '<p class="hint">' + t(
      "سبعة وكلاء بخبرة مهندس أول يعملون على بيانات المشروع بالتتابع: معماري، إنشائي، ميكانيكي، كهربائي، تصميم داخلي، مساحة كميات، ومراجعة نظامية. ثم يُفحص تعارض المخرجات بين التخصصات.",
      "Seven senior-level agents work through the project record in sequence — architecture, structural, mechanical, electrical, interior, quantity surveying and regulation review — and their outputs are then cross-checked for clashes between disciplines.") +
    "</p>";

  var button = '<div class="formactions"><button class="primary" id="run-alarrab" type="button"' +
    (D.status === "running" ? " disabled" : "") + ">" +
    (D.status === "running" ? t("جارٍ التشغيل…", "Running…") :
      (D.data ? t("إعادة تشغيل الوكلاء", "Re-run the agents") : t("شغّل الوكلاء السبعة", "Run the seven agents"))) +
    '</button><span class="actionhint">' +
    t("يعمل على بيانات تبويب المشروع الحالية.", "Runs against the current Project tab values.") + "</span></div>";

  if (D.status === "auth") {
    button += '<div class="card authbox"><p>' + esc(D.error) + "</p>" +
      '<div class="grid"><label>' + t("رمز الوصول", "Access token") +
      '<input type="password" id="alarrab-token" autocomplete="off" placeholder="Bearer token"></label></div>' +
      '<p class="footnote">' + t(
        "يمكن الحصول على الرمز من نقطة /v1/auth/token. لا يُحفظ الرمز إلا في الذاكرة أثناء الجلسة.",
        "Get a token from /v1/auth/token. It is held in memory for this session only and never stored.") + "</p></div>";
  } else if (D.status === "error") {
    button += '<div class="note fail"><strong>' + t("خطأ", "Error") + ":</strong> " + esc(D.error) + "</div>";
  }

  if (!D.data) {
    var roster = [
      ["مهندس معماري أول", "Senior Architecture Engineer", "الكتلة والبرنامج والمخارج", "Massing, program, egress"],
      ["مهندس إنشائي أول", "Senior Structural Engineer", "النظام الإنشائي والأساسات", "Framing system, foundations"],
      ["مهندس ميكانيكي أول", "Senior Mechanical Engineer", "التكييف والسباكة والحريق", "HVAC, plumbing, fire"],
      ["مهندس كهربائي أول", "Senior Electrical Engineer", "الأحمال والتغذية والتوزيع", "Loads, service, distribution"],
      ["مصمم داخلي أول", "Senior Interior Designer", "الارتفاعات والتشطيبات", "Clear heights, finishes"],
      ["مساح كميات أول", "Senior Quantity Surveyor", "الكميات وخطة التكلفة", "Quantities, cost plan"],
      ["أخصائي مراجعة نظامية أول", "Senior Regulation Review Specialist", "الفحص النظامي والجهات", "Rule checks, authorities"]
    ];
    return head + button + '<div class="agentgrid">' + roster.map(function (r, i) {
      return '<div class="agentchip"><span class="agentno">' + String(i + 1).padStart(2, "0") + "</span>" +
        "<div><strong>" + esc(t(r[0], r[1])) + "</strong><span>" + esc(t(r[2], r[3])) + "</span></div></div>";
    }).join("") + "</div>";
  }

  var d = D.data, h = d.headline, co = d.coordination;
  var stale = D.sig && D.sig !== projSig()
    ? '<div class="note warn"><strong>' + t("نتائج قديمة", "Stale results") + "</strong> — " +
      t("تغيّرت بيانات المشروع بعد آخر تشغيل. أعد تشغيل الوكلاء لتحديث المخرجات.",
        "The project data changed after the last run. Re-run the agents to refresh these outputs.") + "</div>"
    : "";
  /* Units live in the labels so every value is a pure LTR numeral. Mixing
   * digits and units inside one RTL cell reorders them visually. */
  var cards = [
    [t("إجمالي المسطحات (م²)", "Gross floor area (m²)"), Number(h.gfa_m2).toLocaleString("en")],
    [t("النتيجة الأولية (من ١٠٠)", "Preliminary score (of 100)"), String(h.preliminary_score)],
    [t("نطاق التكلفة (مليون ر.س)", "Cost range (SAR million)"),
      (h.cost_low_sar / 1e6).toFixed(2) + "-" + (h.cost_high_sar / 1e6).toFixed(2)],
    [t("المدة التقديرية (شهر)", "Indicative period (months)"), String(h.months)],
    [t("تعارضات التنسيق", "Coordination issues"), String(h.coordination_issues)],
    [t("بنود التحقق", "Verification items"), String(h.verification_items)]
  ];

  var coordination = '<h3 class="section sub">' + t("سجل التنسيق بين التخصصات", "Cross-discipline coordination register") +
    "</h3>" + (co.total === 0 ?
      '<div class="note"><strong>' + t("لا تعارضات", "No clashes") + "</strong> — " +
      t("لم يُرصد تعارض بين مخرجات التخصصات لهذه المعطيات.",
        "No clash was detected between the disciplines for these inputs.") + "</div>" :
      co.issues.map(function (i) {
        return '<div class="note ' + (i.severity === "high" ? "fail" : (i.severity === "medium" ? "warn" : "")) + '">' +
          '<div class="issuehead"><span class="' + sevClass(i.severity) + '">' +
          esc(t(SEV_LABEL[i.severity][0], SEV_LABEL[i.severity][1])) + '</span><span class="issuedisc">' +
          esc(i.disciplines.join(" · ")) + "</span></div>" +
          "<p>" + esc(t(i.ar, i.en)) + "</p>" +
          '<p class="issueact"><strong>' + t("الإجراء", "Action") + ":</strong> " +
          esc(t(i.action_ar, i.action_en)) + "</p></div>";
      }).join(""));

  return head + button + stale +
    '<div class="cards headline">' + cards.map(function (c) {
      return '<div class="metric"><div class="k">' + esc(c[0]) + '</div><div class="v">' + esc(c[1]) + "</div></div>";
    }).join("") + "</div>" +
    coordination +
    '<h3 class="section sub">' + t("تقارير التخصصات", "Discipline reports") + "</h3>" +
    d.agents.map(alarrabAgent).join("") +
    '<p class="footnote">' + esc(t(d.note_ar, d.note_en)) + "</p>";
}

/* ============================ render + events ============================ */

var TABS = [
  ["project", "بيانات المشروع", "Project"],
  ["drawings", "المخططات", "Drawings"],
  ["review", "المراجعة الأولية", "Review"],
  ["permit", "جاهزية الرخصة", "Permit"],
  ["alarrab", "التصميم بواسطة العرّاب", "Design by Alarrab"],
  ["assistant", "مساعد التصميم", "Assistant"],
  ["sources", "المصادر", "Sources"]
];

function render() {
  document.documentElement.setAttribute("dir", S.lang === "ar" ? "rtl" : "ltr");
  document.documentElement.setAttribute("lang", S.lang);
  document.getElementById("app-title").textContent = t("العرّاب لفحص كود البناء", "Alarrab Building Code Review");
  document.getElementById("preview-badge").textContent = t("نسخة تجريبية — مراجعة أولية غير رسمية", "Preview — unofficial preliminary review");
  document.getElementById("lang-toggle").textContent = S.lang === "ar" ? "EN" : "ع";

  document.getElementById("tabs").innerHTML = TABS.map(function (tb) {
    return '<button class="tab' + (S.tab === tb[0] ? " active" : "") + '" data-tab="' + tb[0] + '" type="button">' +
      esc(t(tb[1], tb[2])) + "</button>";
  }).join("");

  var panel = { project: panelProject, drawings: panelDrawings, review: panelReview,
    permit: panelPermit, alarrab: panelAlarrab, assistant: panelAssistant,
    sources: panelSources }[S.tab] || panelProject;
  document.getElementById("main").innerHTML = panel();
}

function onClick(ev) {
  var el = ev.target.closest("[data-tab], [data-sheet], [data-go], #print-sheet, #lang-toggle, #run-alarrab");
  if (!el) { return; }
  if (el.id === "run-alarrab") { runAlarrab(); return; }
  if (el.id === "lang-toggle") { S.lang = S.lang === "ar" ? "en" : "ar"; render(); return; }
  if (el.id === "print-sheet") { window.print(); return; }
  if (el.dataset.tab) { S.tab = el.dataset.tab; render(); return; }
  if (el.dataset.sheet) { S.sheet = el.dataset.sheet; render(); return; }
  if (el.dataset.go) { S.tab = el.dataset.go; render(); }
}

function onChange(ev) {
  var el = ev.target;
  if (el.dataset && el.dataset.field) {
    S.p[el.dataset.field] = el.value;
    if (S.tab === "project") {
      // keep focus: only refresh the derived summary while typing
      var g = geom(), d = document.querySelector(".derived");
      if (d) { d.textContent = fmt(g.plotArea, 0) + " m² · " + fmt(g.bw, 1) + "×" + fmt(g.bd, 1) + " m · " + g.floors + "F · FAR " + fmt(g.far, 2); }
    } else {
      render();
    }
    return;
  }
  if (el.dataset && el.dataset.doc) {
    S.docs[el.dataset.doc] = el.checked;
    render();
  }
}

/* Optional: use the authenticated server engine instead of the local checks.
 * The local engine mirrors data/rules_seed.json so the UI works unauthenticated.
 *
 * async function loadServerAssessment() {
 *   var g = geom();
 *   var res = await fetch(API_BASE + "/v1/assess", {
 *     method: "POST",
 *     headers: { "Content-Type": "application/json" },
 *     body: JSON.stringify({
 *       project_name: S.p.project_name, city: S.p.city, land_use: S.p.land_use,
 *       plot_area_m2: g.plotArea, floors: g.floors, building_height_m: g.height,
 *       setback_front_m: g.sbF, setback_side_m: g.sbS, setback_rear_m: g.sbR,
 *       coverage_ratio: g.coverage, far: g.far, units: g.units, parking_spaces: g.parking
 *     })
 *   });
 *   return res.ok ? res.json() : null;
 * }
 */

document.addEventListener("DOMContentLoaded", function () {
  render();
  document.addEventListener("click", onClick);
  document.addEventListener("input", onChange);
  document.addEventListener("change", onChange);
});
