"""The depth pass must describe the same building, and drift must notice.

These two go together: the depth pass is how a frame's geometry is stated
independently of its lighting and materials, and the drift check is what
refuses a frame that has stopped matching it.
"""
import os
import sys

import numpy as np
import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools", "render"))

import depthpass  # noqa: E402
import drift  # noqa: E402


SCENE = """#version 3.7;
#include "colors.inc"
#include "textures.inc"
global_settings { assumed_gamma 1.0 radiosity { count 100 nearest_count 5 } }
background { rgb <0.5,0.6,0.7> }
sky_sphere { pigment { gradient y color_map { [0 rgb 1][1 rgb 0] } } }
#declare T_Wall = texture { pigment { rgb <0.8,0.8,0.8> } finish { diffuse 0.6 } };
light_source { <3,4,5> color rgb 1 area_light <1,0,0>, <0,0,1>, 3, 3 }
fog { distance 320 color rgb <0.7,0.7,0.8> fog_type 2 }
box { <0,0,0>, <1,2,3> texture { T_Wall } }
box { <2,0,0>, <3,2,3> texture { pigment { rgb 0.2 } finish { specular 0.3 } } }
sphere { <0,1,0>, 0.4 texture { T_Wall } interior { ior 1.5 } }
camera { perspective location <0,1.5,-4> look_at <0,1.2,0> angle 60 }
"""


def test_depth_pass_strips_everything_that_is_not_distance():
    d = depthpass.to_depth(SCENE)
    for banned in ("light_source", "radiosity", "sky_sphere", "interior"):
        assert banned not in d, banned
    assert "fog_type 1" in d
    assert "camera" in d and "look_at" in d          # the view must survive
    assert d.count("box") == 2 and "sphere" in d     # and so must the geometry


def test_depth_pass_keeps_include_directives_intact():
    """`#include "textures.inc"` contains the word `texture`.

    Replacing on the bare substring rewrote the include line into a texture
    block and POV-Ray then failed on an unterminated string several lines
    later, pointing nowhere near the cause.
    """
    d = depthpass.to_depth(SCENE)
    assert '#include "textures.inc"' in d
    assert '#include "colors.inc"' in d


def test_depth_pass_makes_every_surface_black_and_self_lit():
    d = depthpass.to_depth(SCENE)
    assert "rgb <0.8,0.8,0.8>" not in d          # the declared texture is gone
    assert "specular" not in d                   # and so is the inline one
    assert d.count("ambient 1 diffuse 0") >= 3


def test_depth_pass_is_idempotent():
    once = depthpass.to_depth(SCENE)
    assert depthpass.to_depth(once).count("fog_type 1") >= 1


def test_control_polarity_is_near_bright():
    far = np.array([[0.1, 0.9]])                 # fog pass: near dark, far light
    ctl = depthpass.invert_for_control(far)
    assert ctl[0, 0] > ctl[0, 1]                 # control map: near bright
    assert np.isclose(ctl.max(), 1.0) and np.isclose(ctl.min(), 0.0)


def test_control_polarity_handles_a_flat_map():
    assert np.allclose(depthpass.invert_for_control(np.full((4, 4), 0.3)), 0.0)


def _room(seed=0, shift=0, bright=1.0):
    """A synthetic frame: walls, a floor line and a block of furniture."""
    rng = np.random.default_rng(seed)
    a = np.full((120, 200), 0.55)
    a[90:, :] = 0.30                                   # floor
    a[:, 60:66] = 0.75                                 # a reveal
    a[70:95, 110:160] = 0.80                           # furniture
    a += rng.normal(0, 0.01, a.shape)
    a = np.roll(a, shift, axis=1)
    return np.clip(a * bright, 0, 1)


def test_identical_frames_agree_completely():
    s = drift.compare(_room(), _room())
    assert s["recall"] > 0.99 and drift.verdict(s)


def test_relighting_and_grain_are_allowed():
    """What an enhancement is for: same structure, different light."""
    ref = _room(seed=1)
    cand = np.clip(ref * 1.3 + 0.08 + np.random.default_rng(9).normal(0, 0.02, ref.shape), 0, 1)
    s = drift.compare(ref, cand)
    assert drift.verdict(s), s


def test_a_different_room_is_refused():
    other = _room(seed=2)
    other[70:95, 20:70] = 0.9          # furniture somewhere else
    other[:, 60:66] = 0.55             # reveal filled in
    s = drift.compare(_room(seed=1), other)
    assert not drift.verdict(s), s


def test_a_filled_in_opening_is_refused():
    ref = _room(seed=3)
    cand = ref.copy()
    cand[:, 60:66] = 0.55              # the reveal heals over
    cand[70:95, 110:160] = 0.55        # and the furniture dissolves
    s = drift.compare(ref, cand)
    assert not drift.verdict(s), s


def test_size_mismatch_is_an_error_not_a_score():
    with pytest.raises(ValueError):
        drift.compare(_room(), _room()[:, :150])


def test_edges_survive_a_blank_frame():
    assert drift.edges(np.zeros((20, 20))).sum() == 0
    s = drift.compare(np.zeros((20, 20)), np.zeros((20, 20)))
    assert s["recall"] == 0.0 and not drift.verdict(s)
