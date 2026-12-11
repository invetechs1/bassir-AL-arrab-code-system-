"""Build a POV-Ray scene from the villa geometry the drawings are generated from.

Plan coords are (x right, y depth) with z up; POV-Ray is y-up, so plan (x, y)
maps to POV (x, _, y) and heights go to POV y.
"""
import re
import json, math, os, sys

GEOM_PATH = os.environ.get("VILLA_GEOM", "villa_geom.json")
G = json.load(open(GEOM_PATH))
W, D = G["W"], G["D"]
WALL_EXT, WALL_INT, DOOR_W = G["wallExt"], G["wallInt"], G["doorW"]
CEIL = 2.90                 # clear height
DOOR_H, SILL, WIN_H = 2.10, 0.90, 1.45

# ---------------------------------------------------------------- materials
TEX = {
 "floor":   "T_Floor", "wall": "T_Wall", "part": "T_Wall",
 "seat":    "T_FabricGreen", "soft": "T_FabricGrey", "wood": "T_Wood",
 "counter": "T_Stone", "white": "T_White", "green": "T_Rug", "step": "T_Stone",
}
SOFT = {"seat", "soft"}     # rounded, upholstered

def edge_rect(r, side, at, length):
    """Opening rect on a room edge -> (x, y, horiz)."""
    if side == "n":  return (r["x"] + r["w"] * at - length / 2, r["y"], True)
    if side == "s":  return (r["x"] + r["w"] * at - length / 2, r["y"] + r["h"], True)
    if side == "w":  return (r["x"], r["y"] + r["h"] * at - length / 2, False)
    return (r["x"] + r["w"], r["y"] + r["h"] * at - length / 2, False)

def wall_runs(level):
    runs = [(0, 0, W, WALL_EXT), (0, D - WALL_EXT, W, WALL_EXT),
            (0, 0, WALL_EXT, D), (W - WALL_EXT, 0, WALL_EXT, D)]
    t = WALL_INT
    horiz, vert = {}, {}
    for r in G[level]["rooms"]:
        if r["y"] > 0.01:
            horiz.setdefault(round(r["y"] - t / 2, 3), []).append((r["x"], r["x"] + r["w"]))
        if r["y"] + r["h"] < D - 0.01:
            horiz.setdefault(round(r["y"] + r["h"] - t / 2, 3), []).append((r["x"], r["x"] + r["w"]))
        if r["x"] > 0.01:
            vert.setdefault(round(r["x"] - t / 2, 3), []).append((r["y"], r["y"] + r["h"]))
        if r["x"] + r["w"] < W - 0.01:
            vert.setdefault(round(r["x"] + r["w"] - t / 2, 3), []).append((r["y"], r["y"] + r["h"]))

    def merge_spans(spans):
        """Collapse overlapping intervals into one run.

        Two rooms sharing a wall each emit a segment on the same plane, and a
        short one can sit entirely inside a long one. Left as separate boxes
        those give POV-Ray two coincident surfaces and it picks one per ray,
        which shows up as speckle across the whole wall.
        """
        out = []
        for a, b in sorted(spans):
            if out and a <= out[-1][1] + 1e-6:
                out[-1][1] = max(out[-1][1], b)
            else:
                out.append([a, b])
        return out

    for y, spans in horiz.items():
        for a, b in merge_spans(spans):
            runs.append((a, y, b - a, t))
    for x, spans in vert.items():
        for a, b in merge_spans(spans):
            runs.append((x, a, t, b - a))
    return runs

def openings(level):
    """Door and window voids to subtract from the wall system."""
    out = []
    for r in G[level]["rooms"]:
        if r.get("door"):
            d = r["door"]
            x, y, horiz = edge_rect(r, d["side"], d["at"], DOOR_W)
            out.append((x - (0 if horiz else 0.3), y - (0.3 if horiz else 0),
                        DOOR_W if horiz else 0.6, 0.6 if horiz else DOOR_W, 0.0, DOOR_H))
        for w in r.get("win", []):
            x, y, horiz = edge_rect(r, w["side"], w["at"], w["len"])
            on_edge = ((w["side"] == "n" and y < 0.01) or (w["side"] == "s" and abs(y - D) < 0.01) or
                       (w["side"] == "w" and x < 0.01) or (w["side"] == "e" and abs(x - W) < 0.01))
            if not on_edge:
                continue
            out.append((x - (0 if horiz else 0.4), y - (0.4 if horiz else 0),
                        w["len"] if horiz else 0.8, 0.8 if horiz else w["len"], SILL, SILL + WIN_H))
    return out

def glass(level):
    panes = []
    for r in G[level]["rooms"]:
        for w in r.get("win", []):
            x, y, horiz = edge_rect(r, w["side"], w["at"], w["len"])
            on_edge = ((w["side"] == "n" and y < 0.01) or (w["side"] == "s" and abs(y - D) < 0.01) or
                       (w["side"] == "w" and x < 0.01) or (w["side"] == "e" and abs(x - W) < 0.01))
            if not on_edge:
                continue
            if horiz:
                panes.append((x, y - 0.012, w["len"], 0.024, SILL, SILL + WIN_H, w["side"]))
            else:
                panes.append((x - 0.012, y, 0.024, w["len"], SILL, SILL + WIN_H, w["side"]))
    return panes

def box(x, y, w, d, z0, z1):
    return f"box {{ <{x:.3f},{z0:.3f},{y:.3f}>, <{x+w:.3f},{z1:.3f},{y+d:.3f}> }}"

def rbox(x, y, w, d, z0, z1, r=0.06):
    """Rounded box via superellipsoid, for upholstery."""
    cx, cy, cz = x + w / 2, (z0 + z1) / 2, y + d / 2
    sx, sy, sz = max(w / 2, 0.02), max((z1 - z0) / 2, 0.02), max(d / 2, 0.02)
    e = min(0.35, max(0.12, r / max(sx, sy, sz)))
    return (f"superellipsoid {{ <{e:.3f},{e:.3f}> scale <{sx:.3f},{sy:.3f},{sz:.3f}> "
            f"translate <{cx:.3f},{cy:.3f},{cz:.3f}> }}")


# ----------------------------------------------------- library placement
# The drawing engine emits massing boxes. Each one is matched to a component
# in the standard library and rebuilt from it, so the render, the plan tag and
# the schedule all name the same catalogue entry.

import library as LIB


def room_of(b, rooms):
    cx, cy = b["x"] + b["w"] / 2, b["y"] + b["d"] / 2
    for r in rooms:
        if r["x"] <= cx <= r["x"] + r["w"] and r["y"] <= cy <= r["y"] + r["h"]:
            return r
    return None


def _centre(r):
    return (r["x"] + r["w"] / 2, r["y"] + r["h"] / 2)


def _nearest_table(b, solids):
    best = None
    for o in solids:
        if o["kind"] != "wood" or not (0.60 <= round(o["h"], 2) <= 0.90):
            continue
        if o["w"] * o["d"] < 0.25:
            continue
        cx, cy = o["x"] + o["w"] / 2, o["y"] + o["d"] / 2
        dist = (cx - b["x"]) ** 2 + (cy - b["y"]) ** 2
        if best is None or dist < best[0]:
            best = (dist, cx, cy)
    return (best[1], best[2]) if best else None


def kitchen_run(b, r):
    """A counter run also carries the splashback, wall units, sink and hob."""
    face = LIB.facing_side(b["x"], b["y"], b["w"], b["d"], _centre(r))
    out = LIB.base_units(b["x"], b["y"], b["w"], b["d"], face)
    codes = ["KIT-701"]
    horiz = b["w"] >= b["d"]
    run = b["w"] if horiz else b["d"]
    if run > 1.4:                      # only the main run gets uppers and appliances
        out += LIB.splashback(b["x"], b["y"], b["w"], b["d"], face)
        codes.append("KIT-703")
        if horiz:
            out += LIB.wall_units(b["x"], b["y"] + (b["d"] - 0.35 if face == "s" else 0),
                                  b["w"] * 0.62, 0.35, face)
        else:
            out += LIB.wall_units(b["x"] + (b["w"] - 0.35 if face == "e" else 0), b["y"],
                                  0.35, b["d"] * 0.62, face)
        codes.append("KIT-702")
        cx, cy = b["x"] + b["w"] / 2, b["y"] + b["d"] / 2
        if horiz:
            out += LIB.sink(b["x"] + b["w"] * 0.30, cy)
            out += LIB.hob(b["x"] + b["w"] * 0.68, cy)
        else:
            out += LIB.sink(cx, b["y"] + b["d"] * 0.30)
            out += LIB.hob(cx, b["y"] + b["d"] * 0.68)
        codes += ["SNK-704", "HOB-705"]
    return codes, out


def place(b, rooms, solids):
    """Return (catalogue codes, [(geometry, texture)]) or None to fall back."""
    k, h = b["kind"], round(b["h"], 2)
    x, y, w, d, z = b["x"], b["y"], b["w"], b["d"], b["z"]
    foot, thin = w * d, min(w, d) < 0.12
    r = room_of(b, rooms)
    ctr = _centre(r) if r else (x, y)
    face = LIB.facing_side(x, y, w, d, ctr)
    rtype = r["type"] if r else ""

    if k == "wood":
        if 0.85 <= h <= 0.92 and thin:        return [], []          # chair back, in the chair
        if 0.90 <= h <= 1.05 and thin:        return [], []          # headboard, in the bed
        if h <= 0.47 and foot <= 0.16:
            return ["CHR-501"], LIB.dining_chair(x, y, w, d, _nearest_table(b, solids))
        if h >= 1.5:                          return ["WRD-604"], LIB.wardrobe(x, y, w, d, h, face)
        if 0.44 <= h <= 0.56 and foot <= 0.32:
            return ["NIG-603"], LIB.bedside(x, y, w, d, h, face)
        if 0.44 <= h <= 0.56:                 return ["TVU-402"], LIB.tv_unit(x, y, w, d, h, face)
        if 0.80 <= h <= 0.92:                 return ["CON-403"], LIB.console(x, y, w, d, h)
        if 0.60 <= h <= 0.92:
            if rtype in ("bed", "bed_master"):
                return ["DSK-605"], LIB.desk(x, y, w, d, h)
            return ["TBL-501"], LIB.dining_table(x, y, w, d, h)
        if h <= 0.44:                         return ["TBL-401"], LIB.coffee_table(x, y, w, d, h)
        return None

    if k == "soft":
        if 0.47 <= h <= 0.53 and foot >= 1.5:
            head = LIB.facing_side(x, y, w, d, (ctr[0], ctr[1] - 99))   # head to the far wall
            # a headboard in front of glazing blocks the window, so cap it
            # below the sill when the head wall carries one
            win_sides = {ww["side"] for ww in (r.get("win") or [])} if r else set()
            hb = 0.80 if head in win_sides else 1.10
            return (["BED-601" if w >= 1.6 else "BED-602"],
                    LIB.bed(x, y, w, d, head, double=w >= 1.6, hb_max=hb))
        if h <= 0.46 and foot >= 0.9:
            return ["SOF-301"], LIB.sofa(x, y, w, d, face)
        if h <= 0.5 and foot < 0.9:           return ["ARM-101"], LIB.armchair(x, y, w, d, face)
        return [], []                          # sofa arms and back, built by the sofa

    if k == "seat":
        if h <= 0.5:
            wall = {"n": "s", "s": "n", "e": "w", "w": "e"}[face]
            return ["MAJ-201"], LIB.majlis_bench(x, y, w, d, wall)
        return [], []                          # bench backs, built by the bench

    if k == "counter" and r:                   return kitchen_run(b, r)
    if k == "white":
        if h >= 1.5:                           return ["FRG-706"], LIB.fridge(x, y, w, d, h, face)
        if h <= 0.10:                          return ["SHW-803"], LIB.shower(x, y, w, d)
        if h <= 0.14 and z > 0.3:              return [], []          # pillow band, in the bed
        if 0.25 <= h <= 0.35:                  return ["BAS-802"], LIB.basin(x, y, w, d)
        if 0.38 <= h <= 0.50:                  return ["WCP-801"], LIB.wc_pan(x, y, w, d, face)
        return [], []                          # cistern, built with the pan
    if k == "green":                           return ["RUG-901"], LIB.rug(x, y, w, d)
    return None


def dress(code, b, r, face, head=None):
    """Accessories for one placed piece.

    A room that holds only its scheduled furniture reads as a showroom, not as
    a photograph. The stylist's layer — cushions, a throw, books, a bowl, a
    plant — is what the eye uses to decide an image is of a real place.
    """
    x, y, w, d, h = b["x"], b["y"], b["w"], b["d"], round(b["h"], 2)
    cx, cy = x + w / 2, y + d / 2
    out = []
    if code == "SOF-301":
        # keep the cushions clear of the rolled arms
        ax, aw = (x + 0.20, w - 0.40) if w >= d else (x, w)
        ay, ad = (y, d) if w >= d else (y + 0.20, d - 0.40)
        out += LIB.cushions(ax, ay, aw, ad, face, 0.46, back=0.17)
        out += LIB.throw(x, y, w, d, face, 0.46)
    elif code == "MAJ-201":
        out += LIB.cushions(x, y, w, d, face, 0.46,
                            n=max(2, int(max(w, d) / 0.95)), back=0.16)
    elif code == "ARM-101":
        out += LIB.cushions(x, y, w, d, face, 0.46, n=1, back=0.17)
    elif code == "TBL-401":                      # coffee table
        top = b["z"] + h
        along_x = w >= d
        a = (cx - (w * 0.20 if along_x else 0), cy - (0 if along_x else d * 0.20))
        c = (cx + (w * 0.22 if along_x else 0), cy + (0 if along_x else d * 0.22))
        out += LIB.book_stack(a[0], a[1], top)
        out += LIB.bowl(c[0], c[1], top, 0.10)
    elif code == "TBL-501":                      # dining table
        out += LIB.vase(cx, cy, b["z"] + h, 0.26)
    elif code == "CON-403":                      # console
        top = b["z"] + h
        along_x = w >= d
        out += LIB.vase(cx - (w * 0.24 if along_x else 0),
                        cy - (0 if along_x else d * 0.24), top, 0.30)
        out += LIB.book_stack(cx + (w * 0.24 if along_x else 0),
                              cy + (0 if along_x else d * 0.24), top, 2)
    elif code == "TVU-402":
        out += LIB.bowl(cx + w * 0.30, cy, b["z"] + h, 0.09, "M_Ceramic")
    elif code in ("BED-601", "BED-602") and head:
        top = b["z"] + h + 0.02
        out += LIB.bed_throw(x, y, w, d, head, top)
        # accent cushions in front of the pillows, against the headboard
        face = {"n": "s", "s": "n", "e": "w", "w": "e"}[head]
        if head in ("n", "s"):
            cy0 = y + d * 0.14 if head == "n" else y + d * 0.58
            out += LIB.cushions(x + 0.22, cy0, w - 0.44, d * 0.28, face,
                                top - 0.02, n=2, back=0.02)
        else:
            cx0 = x + w * 0.14 if head == "w" else x + w * 0.58
            out += LIB.cushions(cx0, y + 0.22, w * 0.28, d - 0.44, face,
                                top - 0.02, n=2, back=0.02)
    elif code == "NIG-603":
        out += LIB.table_lamp(cx, cy, b["z"] + h)
    return out


def corner_props(level, rooms, solids, eye=None):
    """One floor plant and one floor lamp per living space, in a free corner.

    `camera_for` only knows about the scheduled furniture, so a prop dropped in
    a corner can end up wrapped around the lens - which is exactly what put the
    living-room camera inside a plant. Keep the props clear of the eye.
    """
    def near_eye(px, py):
        return eye is not None and (px - eye[0]) ** 2 + (py - eye[1]) ** 2 < 1.45 ** 2

    out = []
    for r in rooms:
        if r["type"] not in ("living", "majlis", "family", "dining", "bed_master", "bed"):
            continue
        x0, y0 = r["x"], r["y"]
        x1, y1 = r["x"] + r["w"], r["y"] + r["h"]
        spots = [(x0 + 0.52, y0 + 0.52), (x1 - 0.52, y0 + 0.52),
                 (x0 + 0.52, y1 - 0.52), (x1 - 0.52, y1 - 0.52)]
        free = []
        for sx, sy in spots:
            if near_eye(sx, sy):
                continue
            if all(not (b["x"] - 0.34 < sx < b["x"] + b["w"] + 0.34 and
                        b["y"] - 0.34 < sy < b["y"] + b["d"] + 0.34)
                   for b in solids):
                free.append((sx, sy))
        if free and r["type"] in ("living", "majlis", "family"):
            lx, ly = free[-1]
            out += LIB.floor_lamp(lx, ly)
    return out


# ---------------------------------------------------------------- scene text
HEADER = """#version 3.7;
#include "colors.inc"
#include "textures.inc"

global_settings {
  assumed_gamma 1.0
  max_trace_level 5
  radiosity {
    pretrace_start 0.08 pretrace_end 0.015
    count 330 nearest_count 17 error_bound 0.27
    recursion_limit 2 low_error_factor 0.5
    gray_threshold 0 minimum_reuse 0.008 maximum_reuse 0.05
    brightness 1 adc_bailout 0.02 always_sample off
    normal off media off
    RAD_CACHE
  }
}

#declare T_Floor = texture {
  // 600 x 600 porcelain with a grout joint
  pigment { brick rgb <0.660,0.645,0.622>, rgb <0.858,0.840,0.812>
            brick_size <0.60,4,0.60> mortar 0.007 }
  normal { brick 0.30 brick_size <0.60,4,0.60> mortar 0.007 }
  finish { diffuse 0.62 specular 0.35 roughness 0.0035
           reflection { 0.030 } conserve_energy ambient 0 }
}
#declare T_Wall = texture {
  pigment { rgb <0.928,0.918,0.900> }
  finish { diffuse 0.80 specular 0.02 roughness 0.2 ambient 0 }
}
#declare T_Ceiling = texture {
  pigment { rgb <0.950,0.945,0.935> }
  finish { diffuse 0.72 specular 0.01 ambient 0 }
}
#declare T_FabricGreen = texture {
  pigment { rgb <0.360,0.440,0.400> }
  normal { bumps 0.35 scale 0.012 }
  finish { diffuse 0.68 specular 0.06 roughness 0.35 ambient 0 }
}
#declare T_FabricGrey = texture {
  pigment { rgb <0.545,0.545,0.520> }
  normal { bumps 0.30 scale 0.012 }
  finish { diffuse 0.70 specular 0.05 roughness 0.35 ambient 0 }
}
#declare T_Wood = texture {
  pigment { wood color_map { [0.0 rgb <0.400,0.268,0.160>][0.55 rgb <0.470,0.325,0.196>]
                             [1.0 rgb <0.345,0.222,0.130>] } turbulence 0.16 scale <0.26,0.26,2.4> }
  finish { diffuse 0.56 specular 0.30 roughness 0.006
           reflection { 0.015 } conserve_energy ambient 0 }
}
#declare T_Stone = texture {
  pigment { granite color_map { [0 rgb <0.70,0.695,0.680>][0.5 rgb <0.795,0.790,0.775>]
                                [1 rgb <0.615,0.615,0.605>] } scale 0.11 }
  finish { diffuse 0.55 specular 0.40 roughness 0.004
           reflection { 0.040 } conserve_energy ambient 0 }
}
#declare T_White = texture {
  pigment { rgb <0.955,0.960,0.958> }
  finish { diffuse 0.60 specular 0.42 roughness 0.0035
           reflection { 0.030 } conserve_energy ambient 0 }
}
#declare T_Rug = texture {
  pigment { rgb <0.300,0.382,0.352> }
  normal { bumps 0.7 scale 0.007 }
  finish { diffuse 0.74 specular 0.02 roughness 0.5 ambient 0 }
}
#declare T_Cushion = texture {
  pigment { rgb <0.735,0.700,0.630> }
  normal { bumps 0.42 scale 0.010 }
  finish { diffuse 0.72 specular 0.05 roughness 0.4 ambient 0 }
}
#declare T_Curtain = texture {
  pigment { rgb <0.885,0.865,0.820> }
  normal { waves 0.22 frequency 8 scale 0.34 }
  finish { diffuse 0.76 specular 0.03 roughness 0.45 ambient 0 }
}
#declare T_Plant = texture {
  pigment { rgb <0.235,0.330,0.215> }
  normal { bumps 0.6 scale 0.05 }
  finish { diffuse 0.62 specular 0.12 roughness 0.08 ambient 0 }
}
#declare T_Art = texture {
  pigment { marble turbulence 0.6 color_map { [0 rgb <0.80,0.76,0.70>][0.5 rgb <0.52,0.55,0.53>]
                                              [1 rgb <0.35,0.40,0.42>] } scale 0.5 }
  finish { diffuse 0.6 specular 0.08 ambient 0 }
}
#declare T_Metal = texture {
  pigment { rgb <0.62,0.63,0.645> }
  finish { diffuse 0.25 specular 0.85 roughness 0.008 metallic
           reflection { 0.34 metallic } conserve_energy ambient 0 }
}
#declare T_Duvet = texture {
  pigment { rgb <0.900,0.895,0.880> }
  normal { bumps 0.18 scale 0.09 }
  finish { diffuse 0.74 specular 0.04 roughness 0.4 ambient 0 }
}
#declare T_Pillow = texture {
  pigment { rgb <0.955,0.950,0.940> }
  normal { bumps 0.22 scale 0.05 }
  finish { diffuse 0.76 specular 0.05 roughness 0.35 ambient 0 }
}
#declare T_CabDoor = texture {
  pigment { rgb <0.905,0.898,0.884> }
  finish { diffuse 0.52 specular 0.36 roughness 0.006
           reflection { 0.028 } conserve_energy ambient 0 }
}
// Glazing at ior 1.0 with no reflection term is optically absent: the windows
// render as holes cut in the wall. Real glass reflects a few percent head-on
// and almost everything at a grazing angle, and carries a green edge tint from
// the iron in the float, both of which the eye reads as "there is glass here".
#declare T_Glass = texture {
  pigment { rgbf <0.994,0.998,0.992,0.968> }
  finish { diffuse 0.0 specular 0.30 roughness 0.0006
           reflection { 0.045, 0.62 falloff 3.6 } conserve_energy ambient 0 }
}
#declare I_Glass = interior { ior 1.0 }

// daylight: warm sun plus a bright sky the windows can see
sky_sphere { pigment { gradient y
  color_map { [0.00 rgb <2.50,2.44,2.32>][0.10 rgb <2.15,2.22,2.32>]
              [0.35 rgb <1.55,1.90,2.38>][1.00 rgb <0.80,1.26,2.10>] }
  scale 2 translate -1 } }
// sun disc, visible through the glazing
sphere { <-1400, 1500, -1900>, 105
  texture { pigment { rgb <9.0,8.4,7.2> } finish { ambient 1 diffuse 0 } }
  no_shadow hollow }

light_source { <-14, 16, -20> color rgb <19.5,17.4,14.2>
  area_light <2.6,0,0>, <0,0,2.6>, 7, 7 circular orient }
// exterior context so the glazing shows a scene rather than flat blue
plane { y, -0.19 texture { pigment { rgb <0.512,0.462,0.386> }
  normal { granite 0.02 scale 0.5 } finish { diffuse 0.34 ambient 0 } } }
#declare T_Far = texture { pigment { rgb <0.64,0.612,0.572> } finish { diffuse 0.30 ambient 0 } };
object { box { <-52,0,-48>, <-30,7.5,-28> } texture { T_Far } }
object { box { <26,0,-44>, <48,5.5,-24> } texture { T_Far } }
object { box { <-48,0,30>, <-26,6.5,50> } texture { T_Far } }
// date palm: a squashed sphere on a stick read as a blob in every window, and
// the glazing is where the eye goes first. Trunk = stacked frond scars, crown =
// individual drooping fronds, so the silhouette breaks up against the sky.
#declare T_Frond = texture { pigment { rgb <0.212,0.276,0.156> }
  normal { bumps 0.35 scale 0.035 }
  finish { diffuse 0.58 specular 0.12 roughness 0.06 ambient 0 } }
#declare T_Trunk = texture {
  pigment { gradient y scale 0.22
    color_map { [0.00 rgb <0.286,0.232,0.170>][0.45 rgb <0.348,0.288,0.212>]
                [0.55 rgb <0.222,0.178,0.128>][1.00 rgb <0.300,0.246,0.180>] } }
  normal { bumps 0.55 scale 0.06 }
  finish { diffuse 0.60 ambient 0 } }

// one frond: a long tapered blade that lifts, then droops under its own weight
#macro Frond(len, droop)
  union {
    #local N = 7;
    #local i = 0;
    #while (i < N)
      #local t0 = i / N;  #local t1 = (i + 1) / N;
      #local y0 = len * (0.42 * t0 - droop * t0 * t0 * 1.35);
      #local y1 = len * (0.42 * t1 - droop * t1 * t1 * 1.35);
      #local r0 = 0.075 * (1 - 0.72 * t0);
      #local r1 = 0.075 * (1 - 0.72 * t1);
      cone { <len * t0, y0, 0>, r0, <len * t1, y1, 0>, r1 }
      // leaflets fan out either side of the rachis in a shallow V
      #if (i > 0)
        #local w = 0.30 * (1 - 0.55 * t0);
        box { <-0.048, -0.004, 0>, <0.048, 0.004, w>
              rotate <-24, 0, 0> translate <len * t0, y0, 0> }
        box { <-0.048, -0.004, -w>, <0.048, 0.004, 0>
              rotate <24, 0, 0> translate <len * t0, y0, 0> }
      #end
      #local i = i + 1;
    #end
  }
#end

#macro Palm(px, pz, h, lean, sd)
  #local S = sd;
  union {
    cone { <0,0,0>, 0.21, <lean * h * 0.06, h, lean * h * 0.03>, 0.145 texture { T_Trunk } }
    #local k = 0;
    #while (k < 11)
      #local a = k * 25.7 + S * 13;
      #local tilt = 8 + mod(k * 37 + S, 46);
      object { Frond(2.05 + mod(k * 17 + S, 7) * 0.075, 0.30 + mod(k * 11 + S, 5) * 0.035)
               texture { T_Frond }
               rotate <0, 0, tilt> rotate <0, a, 0>
               translate <lean * h * 0.06, h - 0.05, lean * h * 0.03> }
      #local k = k + 1;
    #end
    // fruit stalks
    #local k = 0;
    #while (k < 3)
      sphere { <0,0,0>, 0.15 scale <1,0.72,1>
               texture { pigment { rgb <0.336,0.222,0.096> } finish { diffuse 0.55 ambient 0 } }
               rotate <0, k * 118 + S, 0>
               translate <lean * h * 0.06 + 0.42 * cos(k * 2.06), h - 0.30, lean * h * 0.03 + 0.42 * sin(k * 2.06)> }
      #local k = k + 1;
    #end
    translate <px, 0, pz>
  }
#end

object { Palm(-3.2, PALM_A, 4.3, 0.18, 2) }
object { Palm(PALM_BX, PALM_B, 3.7, -0.12, 9) }

// clipped hedge along the boundary, so the ground is not an empty sand plane
#declare T_Reveal = texture {
  pigment { rgb <0.300,0.286,0.264> }
  finish { diffuse 0.30 specular 0.02 ambient 0 }
}
#declare T_Slat = texture {
  pigment { rgb <0.663,0.561,0.416> }
  // grain runs the length of the batten; isotropic bumps at this scale
  // read as cork speckle rather than sawn timber
  normal { bumps 0.16 scale <0.010,0.230,0.010> }
  finish { diffuse 0.52 specular 0.11 roughness 0.034
           reflection { 0.010 } conserve_energy ambient 0 }
}
#declare T_SlatGap = texture {
  pigment { rgb <0.118,0.094,0.070> }
  finish { diffuse 0.22 specular 0.05 ambient 0 }
}
#declare T_StoneWall = texture {
  // Coursed, honed limestone. Two earlier attempts: a granite pattern at
  // half-metre scale, which gave no coursing at all and read as rough
  // render, then flat joint lines from a gradient, which read as pencil
  // ruling on plaster because a drawn joint catches no light. Masonry is a
  // pattern of blocks with a recessed bed between them, so the joints are
  // cut into the surface as well as coloured - under a grazing cove that
  // recess is what throws the shadow that makes the wall read as stone.
  // Sized as ashlar, 920 by 450, not as the 440 by 215 running bond that
  // came out looking like glazed metro tile: the block is what separates
  // dressed stone from brickwork, and the joint is kept tight to match.
  pigment {
    brick
      rgb <0.268,0.254,0.234>,
      rgb <0.684,0.658,0.612>
      brick_size <0.62,0.45,0.92>
      mortar 0.006
  }
  normal {
    average
    normal_map {
      [1.0 brick 0.42 brick_size <0.62,0.45,0.92> mortar 0.006]
      [1.0 granite 0.042 scale 0.038]
    }
  }
  finish { diffuse 0.54 specular 0.05 roughness 0.060
           reflection { 0.008 } conserve_energy ambient 0 }
}
#declare T_Hedge = texture { pigment { rgb <0.150,0.206,0.122> }
  normal { bumps 0.75 scale 0.09 } finish { diffuse 0.56 ambient 0 } }
object { box { <-4.0, 0, HEDGE_N0>, <PLOT_W4, 0.95, HEDGE_N1> } texture { T_Hedge } }
object { box { <-4.0, 0, HEDGE_S0>, <PLOT_W4, 0.95, HEDGE_S1> } texture { T_Hedge } }

// aerial perspective: without it the sand plane meets the sky on a hard line at
// infinity, which no photograph of an outdoor scene ever shows. The distance is
// far beyond any interior surface, so nothing inside the villa is touched.
fog { distance 320 color rgb <0.76,0.79,0.86> fog_type 2 fog_offset 0 fog_alt 26 }

light_source { <26, 15, 24> color rgb <0.055,0.065,0.082>
  area_light <3,0,0>, <0,0,3>, 2, 2 adaptive 1 jitter shadowless }
"""

def dressing(level, eye_xz=None):
    """Curtains, planting, artwork and pendants, as (geometry, texture, code).

    These used to be written straight into the POV-Ray output inside `emit`,
    which meant a second renderer could only have them by copying the rules -
    and a copy drifts. Yielding them instead keeps one description of how a
    room is dressed, whoever is drawing it. Light sources stay with the
    renderer, because each one lights a scene its own way.
    """
    rooms = G[level]["rooms"]
    IN = {"n": (0, 1), "s": (0, -1), "w": (1, 0), "e": (-1, 0)}
    for x, y, w, d, z0, z1, side in glass(level):
        dx, dy = IN[side]
        off, top = 0.20, SILL + WIN_H + 0.30
        if side in ("n", "s"):
            cy = y + dy * off
            for px in (x - 0.32, x + w + 0.04):
                for geo, tex in LIB.curtain(px, cy - 0.055, 0.30, 0.11, top,
                                            pole=(px < x)):
                    if geo:
                        yield geo, tex, "CUR-904"
        else:
            cx = x + dx * off
            for pz in (y - 0.32, y + d + 0.04):
                for geo, tex in LIB.curtain(cx - 0.055, pz, 0.11, 0.30, top,
                                            pole=(pz < y)):
                    if geo:
                        yield geo, tex, "CUR-904"

    def free(bx_, by_, bw, bd):
        for f in G[level]["furn"]:
            if not (bx_ >= f["x"] + f["w"] or bx_ + bw <= f["x"] or
                    by_ >= f["y"] + f["d"] or by_ + bd <= f["y"]):
                return False
        return True

    for r in rooms:
        if r["w"] * r["h"] < 12 or r["type"] in ("stair", "wc", "bath", "kitchen"):
            continue
        for fx, fy in ((0.08, 0.08), (0.92, 0.08), (0.08, 0.92), (0.92, 0.92)):
            px = min(max(r["x"] + r["w"] * fx, r["x"] + 0.36), r["x"] + r["w"] - 0.36)
            pz = min(max(r["y"] + r["h"] * fy, r["y"] + 0.36), r["y"] + r["h"] - 0.36)
            if not free(px - 0.28, pz - 0.28, 0.56, 0.56):
                continue
            if eye_xz and (px - eye_xz[0]) ** 2 + (pz - eye_xz[1]) ** 2 < 1.45 ** 2:
                continue
            for geo, tex in LIB.potted_plant(
                    px, pz, 1.10 if r["type"] in ("living", "majlis", "family") else 0.82):
                yield geo, tex, "PLT-902"
            break

        busy = {w["side"] for w in r.get("win", [])}
        if r.get("door"):
            busy.add(r["door"]["side"])
        for side in ("n", "s", "w", "e"):
            if side in busy:
                continue
            if side == "n":   ax, az, aw, ad = r["x"] + r["w"] / 2 - 0.55, r["y"] + 0.05, 1.10, 0.045
            elif side == "s": ax, az, aw, ad = r["x"] + r["w"] / 2 - 0.55, r["y"] + r["h"] - 0.095, 1.10, 0.045
            elif side == "w": ax, az, aw, ad = r["x"] + 0.05, r["y"] + r["h"] / 2 - 0.55, 0.045, 1.10
            else:             ax, az, aw, ad = r["x"] + r["w"] - 0.095, r["y"] + r["h"] / 2 - 0.55, 0.045, 1.10
            for geo, tex in LIB.artwork(ax, az, aw, ad):
                yield geo, tex, "ART-905"
            break


def pendant_tables(level):
    """The low tables that earn a pendant over them."""
    for bb in G[level]["furn"]:
        if bb["kind"] != "wood" or bb["h"] > 0.8 or bb["w"] < 0.55 or bb["d"] < 0.4:
            continue
        yield bb["x"] + bb["w"] / 2, bb["y"] + bb["d"] / 2


def emit(level, cam, out_path, rad=""):
    rooms = G[level]["rooms"]
    head = HEADER.replace("RAD_CACHE", rad)
    for key, val in (("HEDGE_N0", -2.30), ("HEDGE_N1", -1.60),
                     ("HEDGE_S0", D + 1.60), ("HEDGE_S1", D + 2.30),
                     ("PLOT_W4", W + 4.0), ("PALM_A", -3.40),
                     ("PALM_BX", W + 3.10), ("PALM_B", D * 0.42)):
        head = head.replace(key, f"{val:.2f}")
    L = [head, LIB.MATERIALS]
    used_codes = []
    L.append(cam)

    # floor slab and ceiling
    L.append(f"object {{ {box(-0.3, -0.3, W + 0.6, D + 0.6, -0.18, 0.004)} texture {{ T_Floor }} }}")
    # ceiling. A single flat slab is what a contractor pours when nobody
    # designed the ceiling; the scheme steps it, and the slot left at the
    # inner edge of the dropped band hides the LED that washes the soffit
    # above. That concealed line is the clearest signal in a photograph that
    # a room was designed rather than merely built.
    ceiling = G[level].get("ceiling") or []
    if ceiling:
        L.append(f"object {{ {box(-0.3, -0.3, W + 0.6, D + 0.6, CEIL, CEIL + 0.22)} "
                 f"texture {{ T_Ceiling }} }}")
        for c in ceiling:
            if not c.get("designed"):
                continue
            b, sl, dr = c["band"], c["slot"], c["drop"]
            cx, cy, cw, cd = c["x"], c["y"], c["w"], c["h"]
            # the dropped band, as a frame with the centre field cut out
            outer = box(cx, cy, cw, cd, CEIL - dr, CEIL)
            inner = box(cx + b, cy + b, cw - 2 * b, cd - 2 * b,
                        CEIL - dr - 0.02, CEIL + 0.02)
            L.append(f"difference {{ {outer} {inner} texture {{ T_Ceiling }} }}")
            # the open slot: a shallow reveal on the band's inner face
            rev = box(cx + b - sl, cy + b - sl, cw - 2 * (b - sl), cd - 2 * (b - sl),
                      CEIL - dr, CEIL - dr + 0.015)
            revin = box(cx + b, cy + b, cw - 2 * b, cd - 2 * b,
                        CEIL - dr - 0.02, CEIL - dr + 0.04)
            L.append(f"difference {{ {rev} {revin} texture {{ T_White }} }}")
            # the strip itself, tucked in the slot and aimed up the soffit
            for ax, ay, aw, ad in (
                    (cx + b - sl, cy + b - sl, cw - 2 * (b - sl), sl * 0.8),
                    (cx + b - sl, cy + cd - b, cw - 2 * (b - sl), sl * 0.8),
                    (cx + b - sl, cy + b, sl * 0.8, cd - 2 * b),
                    (cx + cw - b, cy + b, sl * 0.8, cd - 2 * b)):
                if aw <= 0.01 or ad <= 0.01:
                    continue
                L.append(f"light_source {{ <{ax + aw / 2:.3f},{CEIL - dr + 0.05:.3f},"
                         f"{ay + ad / 2:.3f}> color rgb <3.60,2.98,2.05>\n"
                         f"  area_light <{max(aw, 0.02):.3f},0,0>, <0,0,{max(ad, 0.02):.3f}>, "
                         f"5, 5 adaptive 1 }}")
    else:
        L.append(f"object {{ {box(-0.3, -0.3, W + 0.6, D + 0.6, CEIL, CEIL + 0.22)} "
                 f"texture {{ T_Ceiling }} }}")

    # feature walls: one wall per room that carries the scheme
    for fw in (G[level].get("features") or []):
        L.extend(wall_grazer(level, fw))
        face, sign, axis_x, run0, run = feature_frame(level, fw)

        def slab(out0, out1, a0, a1):
            """A layer of the panel, `out0`..`out1` proud of the wall face."""
            t0, t1 = sorted((face + sign * out0, face + sign * out1))
            if axis_x:
                return box(t0, a0, t1 - t0, a1 - a0, fw["z0"], fw["z1"])
            return box(a0, t0, a1 - a0, t1 - t0, fw["z0"], fw["z1"])

        if fw["kind"] == "slat":
            # Every layer is measured out from the wall face. Built from the
            # panel's own box instead, the backer board landed inside the
            # partition, its front face exactly coincident with the plaster -
            # so the renderer was free to show either, and it showed white
            # wall through all 73 grooves. The battens only read at all
            # because they happened to project past it.
            L.append(f"object {{ {slab(-0.002, 0.020, run0, run0 + run)} "
                     f"texture {{ T_SlatGap }} }}")
            pitch, bat = 0.075, 0.046
            n = max(3, int(run / pitch))
            for i in range(n):
                t0 = run0 + i * pitch + (pitch - bat) / 2
                if t0 + bat > run0 + run:
                    break
                L.append(f"object {{ {slab(-0.002, 0.048, t0, t0 + bat)} "
                         f"texture {{ T_Slat }} }}")
        else:
            L.append(f"object {{ {slab(-0.002, 0.030, run0 - 0.012, run0 + run + 0.012)} "
                     f"texture {{ T_StoneWall }} }}")

    # wall system with door and window voids cut out
    runs = "\n    ".join(f"object {{ {box(x, y, w, d, 0, CEIL)} }}" for x, y, w, d in wall_runs(level))
    voids = "\n    ".join(f"object {{ {box(x, y, w, d, z0, z1)} }}"
                          for x, y, w, d, z0, z1 in openings(level))
    L.append(f"difference {{\n  merge {{\n    {runs}\n  }}\n  union {{\n    {voids}\n  }}\n"
             f"  texture {{ T_Wall }}\n}}")

    # skirting
    # skirting must stand proud of the wall; flush with it the two solids
    # share side planes and POV-Ray has to pick a surface per ray
    sk = "\n    ".join(f"object {{ {box(x - 0.014, y - 0.014, w + 0.028, d + 0.028, 0, 0.095)} }}"
                       for x, y, w, d in wall_runs(level))
    L.append(f"difference {{\n  merge {{\n    {sk}\n  }}\n  union {{\n    {voids}\n  }}\n"
             f"  texture {{ T_White }}\n}}")

    # glazing
    for x, y, w, d, z0, z1, side in glass(level):
        L.append(f"object {{ {box(x, y, w, d, z0, z1)} texture {{ T_Glass }} interior {{ I_Glass }} }}")

    # furniture, rebuilt from the standard component library
    for b in G[level]["furn"]:
        res = place(b, rooms, G[level]["furn"])
        if res is not None:
            codes, pieces = res
            used_codes.extend(codes)
            rr = room_of(b, rooms)
            ctr = _centre(rr) if rr else (b["x"], b["y"])
            fc = LIB.facing_side(b["x"], b["y"], b["w"], b["d"], ctr)
            for code in codes:
                hd = LIB.facing_side(b["x"], b["y"], b["w"], b["d"],
                                     (ctr[0], ctr[1] - 99)) if code.startswith("BED") else None
                pieces = list(pieces) + dress(code, b, rr, fc, hd)
            for geo, tex in pieces:
                if not geo:
                    continue
                if tex == "M_Bulb":
                    obj, lit = emit_bulb(geo)
                    L.append(obj)
                    if lit:
                        L.append(lit)
                else:
                    L.append(f"object {{ {geo} texture {{ {tex} }} }}")
            continue
        tex = TEX.get(b["kind"], "T_Wall")
        z0, z1 = b["z"], b["z"] + b["h"]
        geo = (rbox(b["x"], b["y"], b["w"], b["d"], z0, z1)
               if b["kind"] in SOFT and min(b["w"], b["d"], b["h"]) > 0.12
               else box(b["x"], b["y"], b["w"], b["d"], z0, z1))
        L.append(f"object {{ {geo} texture {{ {tex} }} }}")

    m = re.search(r"location <([-\d.]+),([-\d.]+),([-\d.]+)>", cam)
    eye_xz = (float(m.group(1)), float(m.group(3))) if m else None
    for geo, tex in corner_props(level, rooms, G[level]["furn"], eye_xz):
        if not geo:
            continue
        if tex == "M_Bulb":
            obj, lit = emit_bulb(geo)
            L.append(obj)
            if lit:
                L.append(lit)
        else:
            L.append(f"object {{ {geo} texture {{ {tex} }} }}")

    # portal lights sitting in the window openings
    IN0 = {"n": (0, 1), "s": (0, -1), "w": (1, 0), "e": (-1, 0)}
    for x, y, w, d, z0, z1, side in glass(level):
        dx, dy = IN0[side]
        cx, cy = x + w / 2 + dx * 0.10, y + d / 2 + dy * 0.10
        cz = (z0 + z1) / 2
        span = max(w, d)
        if side in ("n", "s"):
            a1, a2 = f"<{span:.2f},0,0>", f"<0,{(z1-z0):.2f},0>"
        else:
            a1, a2 = f"<0,0,{span:.2f}>", f"<0,{(z1-z0):.2f},0>"
        L.append(f"light_source {{ <{cx:.2f},{cz:.2f},{cy:.2f}> color rgb <0.95,1.02,1.18>\n"
                 f"  area_light {a1}, {a2}, 5, 5 }}")

    for geo, tex, code in dressing(level, eye_xz):
        used_codes.append(code)
        if tex == "M_Bulb":
            obj, lit = emit_bulb(geo)
            L.append(obj)
            if lit:
                L.append(lit)
        else:
            L.append(f"object {{ {geo} texture {{ {tex} }} }}")

    # pendant bodies come from the shared dressing; the lamp inside each one
    # is POV-Ray's own
    for cx, cy in pendant_tables(level):
        for geo, tex in LIB.pendant(cx, cy, CEIL):
            L.append(f"object {{ {geo} texture {{ {tex} }} }}")
        used_codes.append("LGT-903")
        for geo, tex in LIB.pendant(cx, cy, CEIL):
            if tex == "M_Bulb":
                _obj, lit = emit_bulb(geo)
                if lit:
                    L.append(lit)

    # ceiling downlights, one per room
    for r in rooms:
        if r["w"] * r["h"] < 7:
            continue
        cx, cy = r["x"] + r["w"] / 2, r["y"] + r["h"] / 2
        L.append(f"light_source {{ <{cx:.2f},{CEIL-0.12:.2f},{cy:.2f}> color rgb <0.11,0.103,0.090>\n"
                 f"  area_light <0.40,0,0>, <0,0,0.40>, 5, 5 circular orient }}")
        L.append(f"object {{ {box(cx-0.18, cy-0.18, 0.36, 0.36, CEIL-0.03, CEIL-0.005)} "
                 f"texture {{ pigment {{ rgb <0.97,0.96,0.94> }} finish {{ diffuse 0.3 specular 0.2 ambient 0 }} }} }}")

    open(out_path, "w").write("\n".join(L) + "\n")

    return sorted(set(used_codes))

_BULB_RE = re.compile(
    r"sphere \{ <0,0,0>, ([0-9.]+) scale <[^>]*> translate "
    r"<(-?[0-9.]+),(-?[0-9.]+),(-?[0-9.]+)> \}")


def emit_bulb(geo, power=1.0):
    """The bulb object and its light, as a pair.

    The glass has to be `no_shadow`. A light placed at the centre of the bulb
    sits inside the bulb's own geometry, and an opaque sphere around a lamp
    stops every ray it casts: the first attempt lit the room with exactly
    nothing, eight lamps contributing 0.000.
    """
    lit = bulb_light(geo, power)
    obj = f"object {{ {geo} texture {{ M_Bulb }} no_shadow }}"
    return obj, lit


def bulb_light(geo, power=1.0):
    """Make a bulb emit, taking its position from the bulb itself.

    Every lamp in the library already carries an `M_Bulb` sphere, and until
    now that sphere was scenery: the bedside lamps, the floor lamps and the
    pendants were modelled, shaded and lit nothing at all. The only artificial
    light in a room was a ceiling downlight at a thirtieth of the cove's
    output, so interiors were lit by daylight alone and read as daylight
    alone - no warm pools, no falloff, none of the layering that says someone
    lives here.

    Reading the position back out of the bulb's own geometry means a lamp
    lights by virtue of being a lamp. Add one anywhere, in any room, and it
    illuminates; nothing has to be registered in a second place and kept in
    step. Output scales with the bulb's area, so the larger pendant globe
    reads brighter than a bedside bulb without anyone choosing a number twice.
    """
    m = _BULB_RE.search(geo)
    if m is None:
        return None
    r, x, y, z = (float(v) for v in m.groups())
    k = power * (r / 0.040) ** 2
    return (f"light_source {{ <{x:.3f},{y:.3f},{z:.3f}> "
            f"color rgb <{2.05 * k:.3f},{1.63 * k:.3f},{1.12 * k:.3f}> "
            f"area_light <0.045,0,0>, <0,0,0.045>, 3, 3 circular orient adaptive 1 "
            f"fade_distance 0.70 fade_power 2 }}")


def feature_frame(level, fw):
    """Where a feature panel's visible face is, and which way the room lies.

    Returns (face, sign, axis_x, run0, run): `face` is the wall surface the
    panel is applied to and `sign` points from it into the room, so everything
    built on the panel - backer, battens, the cove in front of them - is
    measured outward from the plaster rather than from the slab coordinates.
    """
    r = next(x for x in G[level]["rooms"] if x["key"] == fw["key"])
    if fw["w"] <= fw["d"]:                      # panel faces along x
        thin0, thin1, run0, run = fw["x"], fw["x"] + fw["w"], fw["y"], fw["d"]
        rt0, rt1 = r["x"], r["x"] + r["w"]
        axis_x = True
    else:
        thin0, thin1, run0, run = fw["y"], fw["y"] + fw["d"], fw["x"], fw["w"]
        rt0, rt1 = r["y"], r["y"] + r["h"]
        axis_x = False
    if 0.5 * (rt0 + rt1) < 0.5 * (thin0 + thin1):
        return thin0, -1.0, axis_x, run0, run
    return thin1, 1.0, axis_x, run0, run


def wall_grazer(level, fw):
    """Concealed LED washing down a feature wall, as the detail is built.

    Measured off the first feature-wall frame: the panel sat at the same
    luminance as the plaster soffit above it (0.78 against 0.78), so the wall
    carried no more weight in the frame than the ceiling did, and the relief
    between battens and grooves - real enough in the data, a bit over a stop -
    was spent on nothing. A slat wall reads because it is grazed: the light
    enters near-parallel to the face, so each batten casts its own shadow into
    the groove beside it and the wall falls off from top to bottom. A lamp out
    in the room would flatten exactly what the battens are there to do.
    """
    face, sign, axis_x, run0, run = feature_frame(level, fw)

    # One continuous strip, not a row of spots. Rendered as six spotlights the
    # wash broke into six scallops with dark wall between them and a thin
    # streak under each lamp - the signature of point sources pretending to be
    # a cove. An area light stretched along the run is the fixture as built,
    # and it is also the only way the shadow each batten throws stays the same
    # length from one end of the wall to the other.
    lx = face + sign * 0.185
    mid = run0 + 0.5 * run
    px, pz = ((lx, mid) if axis_x else (mid, lx))
    strip = run - 0.18
    ax2 = f"<0,0,{strip:.3f}>" if axis_x else f"<{strip:.3f},0,0>"
    ax1 = "<0.030,0,0>" if axis_x else "<0,0,0.030>"
    n = max(12, min(28, int(round(strip / 0.26))))
    lamp_y = fw["z1"] + 0.06

    # The fascia the strip hides behind. Without it the lamp is not a grazer
    # at all but a second room light: left open, it put more light on the
    # ceiling soffit (2.63) than on the wall it was aimed at (1.74), and the
    # bounce came back to fill the grooves, dropping the batten-to-groove
    # contrast from 2.58 to 1.50 - the wash erasing the relief it was added to
    # show. Boxing it in sends the output down the face and nowhere else,
    # which is both why the detail is built this way and why it reads.
    fin = face + sign * 0.225
    f0, f1 = (fin, fin + sign * 0.018)[::1 if sign > 0 else -1]
    top = fw["z1"] + 0.26
    for c in (G[level].get("ceiling") or []):
        if c.get("key") == fw["key"] and c.get("soffit"):
            top = max(fw["z1"] + 0.10, c["soffit"] - 0.005)
            break
    if axis_x:
        baffle = box(f0, run0 - 0.09, abs(f1 - f0), run + 0.18, fw["z1"] - 0.03, top)
    else:
        baffle = box(run0 - 0.09, f0, run + 0.18, abs(f1 - f0), fw["z1"] - 0.03, top)

    return [f"object {{ {baffle} texture {{ T_Reveal }} }}",
            f"light_source {{ <{px:.3f},{lamp_y:.3f},{pz:.3f}> "
            f"color rgb <5.13,4.33,3.05> "
            f"area_light {ax1}, {ax2}, 2, {n} adaptive 1 jitter "
            f"fade_distance 2.20 fade_power 1.6 }}"]


def _blocked(level, px, pz, h, clear=0.22, any_height=False):
    """True if the eye is inside, or too close to, a piece of furniture.

    Testing only at eye height lets the camera stand directly over a table:
    nothing occupies 1.52 m there, but a table top 300 mm from the lens
    still fills the bottom half of the frame as a dark slab. `any_height`
    keeps a working distance from everything, whatever its height.
    """
    for f in G[level]["furn"]:
        if (f["x"] - clear <= px <= f["x"] + f["w"] + clear and
                f["y"] - clear <= pz <= f["y"] + f["d"] + clear and
                (any_height or f["z"] <= h <= f["z"] + f["h"])):
            return True
    return False


def camera_for(level, room_key, eye=(0.88, 0.86), target=(0.30, 0.22),
               h=1.52, th=1.05, angle=62, aperture=0.0, blur=9):
    """Camera placed by fractions of the room rect, so framing is deliberate.

    eye/target are (fx, fy) fractions of the room's own rectangle.
    """
    r = next(x for x in G[level]["rooms"] if x["key"] == room_key)
    ex, ez = r["x"] + r["w"] * eye[0], r["y"] + r["h"] * eye[1]
    tx, tz = r["x"] + r["w"] * target[0], r["y"] + r["h"] * target[1]

    def blocked(px, pz, clear=0.22, any_height=False):
        return _blocked(level, px, pz, h, clear, any_height)

    # prefer a spot with a real working distance from every piece; fall back to
    # the height test alone rather than fail in a room that is simply tight
    if blocked(ex, ez, 0.60, any_height=True):
        for cl, ah in ((0.60, True), (0.40, True), (0.22, False)):
            cands = []
            for fx in (0.08, 0.5, 0.92, 0.2, 0.8, 0.35, 0.65):
                for fy in (0.92, 0.08, 0.5, 0.8, 0.2, 0.65, 0.35):
                    cx2 = r["x"] + r["w"] * fx
                    cz2 = r["y"] + r["h"] * fy
                    if blocked(cx2, cz2, cl, any_height=ah):
                        continue
                    cands.append(((cx2 - tx) ** 2 + (cz2 - tz) ** 2, cx2, cz2))
            if cands:
                _, ex, ez = max(cands)
                break

    if blocked(ex, ez):
        # slide along the room edges until the eye is in clear air
        best = None
        for fx in (0.08, 0.2, 0.35, 0.5, 0.65, 0.8, 0.92):
            for fy in (0.92, 0.8, 0.08, 0.2, 0.65, 0.5):
                cx2, cz2 = r["x"] + r["w"] * fx, r["y"] + r["h"] * fy
                if blocked(cx2, cz2):
                    continue
                d2 = (cx2 - tx) ** 2 + (cz2 - tz) ** 2
                if best is None or d2 > best[0]:
                    best = (d2, cx2, cz2)
        if best:
            _, ex, ez = best
        else:
            raise SystemExit(f"no clear camera position in {room_key}")
    dist = ((ex - tx) ** 2 + (ez - tz) ** 2) ** 0.5
    dof = ("" if aperture <= 0 else
           f"\n  aperture {aperture:.3f} focal_point <{tx:.2f},{th},{tz:.2f}> "
           f"blur_samples {blur} confidence 0.90 variance 1/64")
    return (f"camera {{ perspective location <{ex:.2f},{h},{ez:.2f}> "
            f"look_at <{tx:.2f},{th},{tz:.2f}> angle {angle}{dof} }}")


def feature_camera(level, room_key, h=1.47, angle_pref=62, angle_min=54,
                   angle_max=72, clear_far=0.38, clear_end=0.40,
                   aspect=1.60, aperture=0.0, blur=9):
    """Camera squared up on a room's feature wall - the shot a designer takes.

    The panel, not the room, sets the framing: the lens aims at the middle of
    the panel's run at the panel's own mid-height, and the eye is placed so the
    whole run fits. Where the room is too shallow for a centred, head-on shot,
    the eye slides toward one end of the run rather than the lens being opened
    past the point where straight lines start to bow: the angle a wall of
    length L subtends is widest from directly in front of its centre
    (2*atan(L/2d)) and narrows toward either end (atan(L/d)), so the corner is
    what buys back the field of view. That is also where a photographer stands.
    """
    import math

    r = next(x for x in G[level]["rooms"] if x["key"] == room_key)
    fw = next((f for f in (G[level].get("features") or [])
               if f["key"] == room_key), None)
    if fw is None:
        raise SystemExit(f"{room_key} on {level} has no feature wall")

    # the panel is a thin slab: the short side is its thickness, the long side
    # is the run we have to frame. Read the axis off the box instead of the
    # side letter, so an n/s panel needs no special case.
    if fw["w"] <= fw["d"]:                      # panel faces along x
        thin0, thin1, run0, run = fw["x"], fw["x"] + fw["w"], fw["y"], fw["d"]
        rt0, rt1 = r["x"], r["x"] + r["w"]      # room extent across the view
        rr0, rr1 = r["y"], r["y"] + r["h"]      # room extent along the run
        axis_x = True
    else:                                       # panel faces along z
        thin0, thin1, run0, run = fw["y"], fw["y"] + fw["d"], fw["x"], fw["w"]
        rt0, rt1 = r["y"], r["y"] + r["h"]
        rr0, rr1 = r["x"], r["x"] + r["w"]
        axis_x = False

    # which side of the panel the room is on, from the room's own centre
    room_mid = 0.5 * (rt0 + rt1)
    if room_mid < 0.5 * (thin0 + thin1):
        face, sign, limit = thin0, -1.0, rt0 + clear_far
    else:
        face, sign, limit = thin1, 1.0, rt1 - clear_far
    depth = abs(face - limit)

    # distance that fits the run head-on at the preferred angle, capped by the
    # room, floored so the shot never becomes a close-up of the panel
    want = (0.5 * run) / math.tan(math.radians(angle_pref) / 2.0)
    dist = max(min(want, depth), min(depth, 1.45))
    target_run = run0 + 0.5 * run
    th = 0.5 * (fw["z0"] + fw["z1"])

    def place(d, run_at):
        return ((face + sign * d, run_at) if axis_x else (run_at, face + sign * d))

    def ends(d, run_at):
        """Signed angles, off the wall normal, to the two ends of the run."""
        return (math.atan((run0 - run_at) / d),
                math.atan((run0 + run - run_at) / d))

    def need_angle(d, run_at):
        """Horizontal field the whole panel needs, corners and all.

        Taking this from the run alone frames the wall horizontally and then
        crops its feet: a corner out at the edge of the frame is reached along
        a longer ray, so its depth along the view axis is shorter than the
        standoff and its height subtends a wider angle than the same height
        does at the centre. Shot square that slack is invisible, but from the
        end of a long wall - the position a shallow room forces - the bottom
        corners went out of frame while the run itself still fitted. So the
        field is solved against the panel's eight corners in the camera's own
        basis, the vertical converted through the frame's aspect.
        """
        a1, a2 = ends(d, run_at)
        aim = run_at + d * math.tan(0.5 * (a1 + a2))
        ex0, ez0 = place(d, run_at)
        tx0, tz0 = (face, aim) if axis_x else (aim, face)
        th0 = 0.5 * (fw["z0"] + fw["z1"])

        fx, fy, fz = tx0 - ex0, th0 - h, tz0 - ez0
        fl = math.sqrt(fx * fx + fy * fy + fz * fz)
        fx, fy, fz = fx / fl, fy / fl, fz / fl
        # right = fwd x up_world, then true up = right x fwd
        # right = fwd x world-up, flattened; true up = right x fwd
        rx, ry, rz = -fz, 0.0, fx
        rl = math.hypot(rx, rz) or 1.0
        rx, rz = rx / rl, rz / rl
        ux = ry * fz - rz * fy
        uy = rz * fx - rx * fz
        uz = rx * fy - ry * fx

        half = 0.0
        for cx in (thin0, thin1):
            for cz in (run0, run0 + run):
                for cy in (fw["z0"], fw["z1"]):
                    vx, vy, vz = cx - ex0, cy - h, cz - ez0
                    depth = vx * fx + vy * fy + vz * fz
                    if depth <= 0.05:
                        return 999.0
                    u = abs(vx * rx + vz * rz) / depth
                    w = abs(vx * ux + vy * uy + vz * uz) / depth
                    half = max(half, u, w * aspect)
        return 2.0 * math.degrees(math.atan(half))

    # walk outward from dead centre; the first position that both fits the run
    # and stands in clear air wins, so a roomy space keeps the symmetrical shot
    span = [0.50, 0.42, 0.58, 0.34, 0.66, 0.24, 0.76, 0.14, 0.86, 0.07, 0.93]
    best = None
    for d in (dist, dist * 0.88, dist * 0.76, dist * 0.64):
        if d < 1.0:
            continue
        for fr in span:
            run_at = min(max(run0 + run * fr, rr0 + clear_end), rr1 - clear_end)
            px, pz = place(d, run_at)
            if _blocked(level, px, pz, h, 0.34, any_height=True):
                continue
            need = need_angle(d, run_at)
            fits = need <= angle_max
            # prefer a shot that fits, then a square one, then a deep one
            score = (0 if fits else 1, abs(fr - 0.5), -d)
            if best is None or score < best[0]:
                best = (score, px, pz, run_at, d, need)
        if best is not None and best[0][0] == 0:
            break
    if best is None:
        # tight room, every clear spot rejected: stand as far back as the room
        # allows and accept whatever the furniture does to the foreground
        run_at = min(max(target_run, rr0 + clear_end), rr1 - clear_end)
        px, pz = place(max(dist, 1.0), run_at)
        best = ((1, 0.0, 0.0), px, pz, run_at, max(dist, 1.0),
                need_angle(max(dist, 1.0), run_at))

    _, ex, ez, run_at, d, need = best

    # Aim along the bisector of the two ends rather than at the panel's
    # midpoint. From dead centre these are the same ray, so a square shot is
    # unaffected; from a corner they are not, and it is the bisector that makes
    # the whole run fit the frame - aiming at the midpoint of a wall whose far
    # end is twice as distant as its near end throws the near end out of shot.
    a1, a2 = ends(d, run_at)
    aim_run = run_at + d * math.tan(0.5 * (a1 + a2))
    angle = round(min(angle_max, max(angle_min, need * 1.03)))
    tx, tz = (face, aim_run) if axis_x else (aim_run, face)
    dof = ("" if aperture <= 0 else
           f"\n  aperture {aperture:.3f} focal_point <{tx:.2f},{th:.2f},{tz:.2f}> "
           f"blur_samples {blur} confidence 0.90 variance 1/64")
    return (f"camera {{ perspective location <{ex:.2f},{h},{ez:.2f}> "
            f"look_at <{tx:.2f},{th:.2f},{tz:.2f}> angle {angle}{dof} }}")
