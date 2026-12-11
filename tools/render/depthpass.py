"""Turn a generated scene into a depth pass.

POV-Ray has no Z-buffer output, so depth is obtained the way the renderer
itself can express it: every surface is made black and self-lit, and a
constant fog of pure white is laid over the scene. A camera ray that travels
`d` through fog of distance `D` comes back as `1 - exp(-d/D)`, which rises
with distance and nothing else - the surface under it contributes nothing,
because it is black. The result is a monotonic encoding of distance, which is
all a depth map has to be: consumers normalise it anyway.

Working on the emitted scene rather than inside the emitter keeps the two
honest. The depth pass and the beauty pass are then the same geometry by
construction - same camera, same walls, same furniture - instead of two code
paths that have to be kept in step by hand.
"""
import re

FLAT = "texture { pigment { rgb 0 } finish { ambient 1 diffuse 0 } }"


def _block(src, start):
    """End index (exclusive) of the brace-delimited block opening at/after `start`."""
    i = src.find("{", start)
    if i < 0:
        return -1
    depth = 0
    while i < len(src):
        c = src[i]
        if c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                return i + 1
        i += 1
    return -1


def _replace_blocks(src, keyword, repl):
    """Replace every `keyword { ... }` block, honouring nested braces."""
    out, i = [], 0
    while True:
        j = src.find(keyword, i)
        if j < 0:
            out.append(src[i:])
            return "".join(out)
        # A whole token, not a fragment of a longer one. Checking only the
        # character before was not enough: `#include "textures.inc"` matched
        # on `texture`, and the include line was rewritten into a texture
        # block, which POV-Ray reported as an unterminated string six lines
        # later with nothing to say about the cause.
        after = j + len(keyword)
        before_ok = j == 0 or not (src[j - 1].isalnum() or src[j - 1] == "_")
        after_ok = after >= len(src) or not (src[after].isalnum() or src[after] == "_")
        if not (before_ok and after_ok):
            out.append(src[i:after])
            i = after
            continue
        end = _block(src, j + len(keyword))
        if end < 0:
            out.append(src[i:])
            return "".join(out)
        out.append(src[i:j])
        if repl is not None:
            out.append(repl)
        i = end


def to_depth(pov, fog_distance=14.0):
    """Rewrite a beauty scene as a depth scene.

    `fog_distance` sets how fast depth saturates. It wants to be of the order
    of the deepest view in the scene: much smaller and everything beyond a few
    metres is flat white, much larger and the whole image sits in the first
    few values and quantises into bands.
    """
    s = pov

    # every surface black and self-lit, so only the fog varies with distance
    s = _replace_blocks(s, "texture", FLAT)
    # these would otherwise add light or colour that is not distance
    for kw in ("light_source", "radiosity", "sky_sphere", "fog", "interior"):
        s = _replace_blocks(s, kw, None)
    # a declaration whose body was just removed would leave a dangling name
    s = re.sub(r"#declare\s+\w+\s*=\s*;", "", s)
    s = re.sub(r"#declare\s+(\w+)\s*=\s*" + re.escape(FLAT) + r"\s*;?",
               r"#declare \1 = " + FLAT + ";", s)

    # anything the camera misses is infinitely far away
    s = re.sub(r"background\s*\{[^{}]*\}", "", s)
    s += (f"\nbackground {{ rgb 1 }}\n"
          f"fog {{ fog_type 1 distance {fog_distance:.3f} color rgb 1 }}\n"
          f"global_settings {{ assumed_gamma 1.0 }}\n")
    return s


def invert_for_control(arr):
    """Near bright, far dark - the convention depth-conditioned models expect.

    The fog pass produces the opposite (near black, far white), and a map fed
    in the wrong polarity does not fail loudly: it produces a plausible image
    of the room turned inside out.
    """
    lo, hi = float(arr.min()), float(arr.max())
    if hi - lo < 1e-6:
        return arr * 0.0
    return 1.0 - (arr - lo) / (hi - lo)
