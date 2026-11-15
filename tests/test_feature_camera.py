"""The feature-wall camera must actually contain its feature wall.

These shots exist to show one wall, so the invariant worth guarding is
geometric rather than cosmetic: every corner of the panel falls inside the
frustum, the eye stands inside its own room, and it keeps a working distance
from the furniture. A panel that runs out of frame is the whole shot wasted,
and it fails silently - the render still looks like a room.
"""
import importlib.util
import json
import math
import os
import sys

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RENDER_DIR = os.path.join(ROOT, "tools", "render")


def geometry(side, room=(0.0, 0.0, 7.0, 5.0), furn=()):
    """A single room carrying one feature wall on the named side."""
    x, y, w, h = room
    z0, z1, t, inset = 0.10, 2.55, 0.04, 0.30
    if side == "e":
        panel = dict(x=x + w - t, y=y + inset, w=t, d=h - 2 * inset)
    elif side == "w":
        panel = dict(x=x, y=y + inset, w=t, d=h - 2 * inset)
    elif side == "s":
        panel = dict(x=x + inset, y=y + h - t, w=w - 2 * inset, d=t)
    else:
        panel = dict(x=x + inset, y=y, w=w - 2 * inset, d=t)
    panel.update(key="room", kind="slat", code="FW-01", side=side, z0=z0, z1=z1)
    return {
        "W": 20.0, "D": 25.0, "wallExt": 0.20, "wallInt": 0.10,
        "doorW": 0.90, "ceilH": 3.01,
        "ground": {
            "rooms": [dict(key="room", x=x, y=y, w=w, h=h)],
            "furn": [dict(f) for f in furn],
            "features": [panel],
            "ceiling": [],
        },
    }


def load_scene(tmp_path, geom):
    path = os.path.join(str(tmp_path), "geom.json")
    with open(path, "w") as f:
        json.dump(geom, f)
    os.environ["VILLA_GEOM"] = path
    sys.path.insert(0, RENDER_DIR)
    try:
        spec = importlib.util.spec_from_file_location(
            "scene_under_test", os.path.join(RENDER_DIR, "scene.py"))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
    finally:
        sys.path.remove(RENDER_DIR)
    return mod


def parse_camera(cam):
    import re
    loc = [float(v) for v in re.search(r"location <([^>]+)>", cam).group(1).split(",")]
    at = [float(v) for v in re.search(r"look_at <([^>]+)>", cam).group(1).split(",")]
    angle = float(re.search(r"angle (\d+(?:\.\d+)?)", cam).group(1))
    return loc, at, angle


def panel_in_frame(cam, panel, aspect=1600.0 / 1000.0):
    """Fraction of the panel's eight corners inside the view frustum."""
    loc, at, angle = parse_camera(cam)

    def sub(a, b):
        return [a[i] - b[i] for i in range(3)]

    def dot(a, b):
        return sum(p * q for p, q in zip(a, b))

    def cross(a, b):
        return [a[1] * b[2] - a[2] * b[1],
                a[2] * b[0] - a[0] * b[2],
                a[0] * b[1] - a[1] * b[0]]

    def unit(v):
        m = math.sqrt(dot(v, v))
        return [c / m for c in v]

    fwd = unit(sub(at, loc))
    right = unit(cross(fwd, [0, 1, 0]))
    up = cross(right, fwd)
    hh = math.tan(math.radians(angle) / 2.0)
    vh = hh / aspect

    seen = 0
    corners = 0
    for px in (panel["x"], panel["x"] + panel["w"]):
        for pz in (panel["y"], panel["y"] + panel["d"]):
            for py in (panel["z0"], panel["z1"]):
                corners += 1
                v = sub([px, py, pz], loc)
                depth = dot(v, fwd)
                if depth <= 0.01:
                    continue
                if (abs(dot(v, right) / depth) <= hh
                        and abs(dot(v, up) / depth) <= vh):
                    seen += 1
    return seen / float(corners)


@pytest.mark.parametrize("side", ["n", "e", "s", "w"])
def test_panel_is_fully_framed(tmp_path, side):
    geom = geometry(side)
    scene = load_scene(tmp_path, geom)
    cam = scene.feature_camera("ground", "room")
    panel = geom["ground"]["features"][0]
    assert panel_in_frame(cam, panel) == 1.0


@pytest.mark.parametrize("side", ["n", "e", "s", "w"])
def test_eye_stands_inside_the_room_and_in_front_of_the_wall(tmp_path, side):
    geom = geometry(side)
    scene = load_scene(tmp_path, geom)
    loc, at, _ = parse_camera(scene.feature_camera("ground", "room"))
    r = geom["ground"]["rooms"][0]
    assert r["x"] <= loc[0] <= r["x"] + r["w"]
    assert r["y"] <= loc[2] <= r["y"] + r["h"]
    panel = geom["ground"]["features"][0]
    # the lens looks at the panel, not past it
    assert abs(at[0] - (panel["x"] + panel["w"] / 2)) < panel["w"] / 2 + 0.05 \
        or abs(at[2] - (panel["y"] + panel["d"] / 2)) < panel["d"] / 2 + 0.05


def test_shallow_room_still_frames_the_whole_run(tmp_path):
    """A long wall in a shallow room: too deep to shoot square, so the camera
    has to move to the end of the run rather than simply widen the lens."""
    geom = geometry("w", room=(0.0, 0.0, 4.16, 8.08))
    scene = load_scene(tmp_path, geom)
    cam = scene.feature_camera("ground", "room")
    panel = geom["ground"]["features"][0]
    assert panel_in_frame(cam, panel) == 1.0
    loc, _, angle = parse_camera(cam)
    assert angle <= 72
    # pushed off the centre line of the run, which is what buys the field back
    assert abs(loc[2] - (panel["y"] + panel["d"] / 2)) > 0.5


def test_camera_keeps_clear_of_furniture(tmp_path):
    """A sofa parked where the square shot wants to stand must push the eye
    somewhere else, not be stood inside."""
    blocker = dict(x=2.2, y=1.6, w=2.6, d=1.9, z=0.0, h=0.85)
    geom = geometry("e", furn=[blocker])
    scene = load_scene(tmp_path, geom)
    loc, _, _ = parse_camera(scene.feature_camera("ground", "room"))
    inside = (blocker["x"] <= loc[0] <= blocker["x"] + blocker["w"]
              and blocker["y"] <= loc[2] <= blocker["y"] + blocker["d"])
    assert not inside
    assert panel_in_frame(scene.feature_camera("ground", "room"),
                          geom["ground"]["features"][0]) == 1.0


def test_room_without_a_feature_wall_is_an_error(tmp_path):
    geom = geometry("e")
    geom["ground"]["features"] = []
    scene = load_scene(tmp_path, geom)
    with pytest.raises(SystemExit):
        scene.feature_camera("ground", "room")
