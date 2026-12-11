"""Tone mapping and grade for HDR renders.

POV-Ray writes linear radiance, and values in a daylit interior run well above
1.0. Saving that straight to an 8-bit PNG clips every highlight flat, which is
a large part of why an untreated render reads as CG. This reads the HDR, works
in linear float, and applies the same chain a visualiser would: exposure, a
filmic curve, bloom on the values that were over range, a lens vignette, a
little chromatic aberration and grain, then sRGB encode.
"""
import numpy as np


# ------------------------------------------------------------ Radiance RGBE
def read_hdr(path):
    """Read a Radiance .hdr into a float32 HxWx3 array of linear radiance."""
    with open(path, "rb") as f:
        if not f.readline().startswith(b"#?"):
            raise ValueError("not a Radiance file")
        while True:
            line = f.readline()
            if line.strip() == b"":
                break
        dims = f.readline().decode().split()
        h, w = int(dims[1]), int(dims[3])
        data = np.zeros((h, w, 4), dtype=np.uint8)
        for y in range(h):
            head = f.read(4)
            if len(head) < 4:
                raise ValueError("truncated scanline")
            if head[0] == 2 and head[1] == 2 and (head[2] << 8 | head[3]) == w:
                # adaptive RLE: four separate channel planes
                for c in range(4):
                    x = 0
                    while x < w:
                        n = f.read(1)[0]
                        if n > 128:                       # a run
                            val = f.read(1)[0]
                            data[y, x:x + n - 128, c] = val
                            x += n - 128
                        else:                             # a literal span
                            data[y, x:x + n, c] = np.frombuffer(f.read(n), dtype=np.uint8)
                            x += n
            else:                                          # flat scanline
                rest = f.read(4 * w - 4)
                data[y] = np.frombuffer(head + rest, dtype=np.uint8).reshape(w, 4)

    e = data[:, :, 3].astype(np.int32)
    scale = np.where(e == 0, 0.0, np.ldexp(1.0, e - 136)).astype(np.float32)
    rgb = data[:, :, :3].astype(np.float32) + 0.5
    return rgb * scale[:, :, None]


# ---------------------------------------------------------------- operators
def aces(x):
    """ACES filmic curve — rolls highlights off instead of clipping them."""
    a, b, c, d, e = 2.51, 0.03, 2.43, 0.59, 0.14
    return np.clip((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0)


def _box(a, radius, axis):
    """One box pass along an axis.

    A running sum needs a leading zero so that a window of k = 2r+1 over an
    array padded by r on each side comes back at the original length.
    """
    k = 2 * radius + 1
    pad = [(0, 0)] * a.ndim
    pad[axis] = (radius, radius)
    p = np.pad(a, pad, mode="edge")
    zero = np.zeros_like(np.take(p, [0], axis=axis))
    cs = np.cumsum(np.concatenate([zero, p], axis=axis), axis=axis)
    hi = np.take(cs, range(k, cs.shape[axis]), axis=axis)
    lo = np.take(cs, range(0, cs.shape[axis] - k), axis=axis)
    return (hi - lo) / k


def _blur(img, radius):
    """Separable box blur repeated three times, which approximates a gaussian."""
    if radius < 1:
        return img
    out = img
    for _ in range(3):
        out = _box(out, radius, 0)
        out = _box(out, radius, 1)
    return out


def bloom(lin, threshold=1.0, strength=0.09, radius=None):
    """Light spilling from anything that was over range, as a real lens does."""
    h, w = lin.shape[:2]
    radius = radius or max(3, int(min(h, w) * 0.012))
    over = np.maximum(lin - threshold, 0.0)
    if over.max() <= 0:
        return lin
    return lin + _blur(over, radius) * strength


def vignette(img, amount=0.22):
    h, w = img.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w]
    r = np.sqrt(((xx - w / 2) / (w / 2)) ** 2 + ((yy - h / 2) / (h / 2)) ** 2)
    return img * (1.0 - amount * np.clip(r / 1.414, 0, 1) ** 2.2)[:, :, None]


def chromatic(img, px=1.0):
    """Scale the red and blue channels apart very slightly."""
    h, w = img.shape[:2]
    out = img.copy()
    for c, s in ((0, 1.0 + px / w), (2, 1.0 - px / w)):
        ys = np.clip(((np.arange(h) - h / 2) / s + h / 2).astype(np.int32), 0, h - 1)
        xs = np.clip(((np.arange(w) - w / 2) / s + w / 2).astype(np.int32), 0, w - 1)
        out[:, :, c] = img[np.ix_(ys, xs)][:, :, c]
    return out


def grain(img, amount=0.006, seed=7):
    rng = np.random.default_rng(seed)
    n = rng.normal(0.0, amount, img.shape[:2]).astype(np.float32)
    return np.clip(img + n[:, :, None] * (1.0 - img), 0, 1)


def white_balance(lin, temp=1.0):
    """temp > 1 warms the image, < 1 cools it."""
    g = np.array([temp, 1.0, 2.0 - temp], dtype=np.float32)
    return lin * g


def srgb(lin):
    a = 0.055
    return np.where(lin <= 0.0031308, lin * 12.92, (1 + a) * np.power(lin, 1 / 2.4) - a)


def denoise(lin, albedo=None, normal=None):
    """Intel Open Image Denoise over a linear HDR frame, if it is installed.

    A path tracer pays for every clean pixel in samples, and interior
    daylight - which arrives only by refracting through a window and then
    bouncing - is the slowest case there is. A denoiser is what makes the
    difference between a usable frame and an overnight render, so it is worth
    reaching for; but it is an optional dependency, and without it the caller
    should simply render longer rather than fail.

    Returns the frame unchanged, and says so, when the library is absent.
    """
    try:
        import pyoidn
    except ImportError:
        return lin, False
    src = np.ascontiguousarray(lin, dtype=np.float32)
    out = np.empty_like(src)
    dev = pyoidn.Device(pyoidn.OIDN_DEVICE_TYPE_CPU)
    dev.commit()
    filt = pyoidn.Filter(dev, "RT")
    h, w = src.shape[:2]
    filt.set_image("color", src, pyoidn.OIDN_FORMAT_FLOAT3, w, h)
    if albedo is not None:
        filt.set_image("albedo", np.ascontiguousarray(albedo, dtype=np.float32),
                       pyoidn.OIDN_FORMAT_FLOAT3, w, h)
    if normal is not None:
        filt.set_image("normal", np.ascontiguousarray(normal, dtype=np.float32),
                       pyoidn.OIDN_FORMAT_FLOAT3, w, h)
    filt.set_image("output", out, pyoidn.OIDN_FORMAT_FLOAT3, w, h)
    filt.set_bool("hdr", True)
    filt.commit()
    filt.execute()
    err = dev.get_error()
    if err and err[0] != 0:
        raise RuntimeError(f"OpenImageDenoise failed: {err}")
    return out, True


def meter(lin, target=0.60, lo=0.02, hi=6.0):
    """The exposure that puts this frame's median at `target` after tone mapping.

    One fixed exposure only ever suits the room it was tuned on: a north-facing
    bedroom lit by portal fill alone lands two stops under a sunlit majlis, and
    the same number makes one murky or the other blown. A camera meters every
    frame. `aces` and `srgb` are monotonic, so the median commutes through them
    and the solve is a scalar bisection rather than a search over the image.
    """
    med = float(np.median(lin))
    if med <= 1e-6:
        return 1.0
    one = np.array([0.0], dtype=np.float32)
    for _ in range(50):
        mid = 0.5 * (lo + hi)
        one[0] = med * mid
        if float(srgb(aces(one))[0]) < target:
            lo = mid
        else:
            hi = mid
    return 0.5 * (lo + hi)


def grade(path_in, path_out, exposure=None, temp=1.02, bloom_strength=0.09,
          use_denoise=False, meter_target=0.60, meter_box=None,
          dof_depth=None, dof_strength=0.60,
          vig=0.26, ca=0.45, grain_amount=0.006, contrast=1.13, lift=0.004):
    from PIL import Image
    lin = read_hdr(path_in)
    if use_denoise:
        lin, _ran = denoise(lin)
    if exposure is None:                 # auto-meter unless told otherwise
        # Metering the whole frame exposes for whatever happens to fill it.
        # Two shots of the same wall, one with a dark tiled floor across the
        # bottom third and one without, came back a stop apart - the floor
        # moved the median, so the subject moved with it. `meter_box` meters
        # on the subject and applies the result to the whole frame.
        sub = lin
        if meter_box:
            h, w = lin.shape[:2]
            x0, y0, x1, y1 = meter_box
            sub = lin[int(y0 * h):max(int(y1 * h), int(y0 * h) + 1),
                      int(x0 * w):max(int(x1 * w), int(x0 * w) + 1)]
        exposure = meter(sub, target=meter_target)
    lin = lin * exposure
    # Defocus belongs in linear light, before the tone curve: a highlight
    # spread by a real lens carries its full energy into the blur, which is
    # what makes a defocused specular bloom instead of turning grey.
    if dof_depth is not None:
        lin = depth_of_field(lin, dof_depth, strength=dof_strength, levels=2)
    lin = white_balance(lin, temp)
    lin = bloom(lin, 1.0, bloom_strength)
    img = aces(lin)
    img = np.clip((img - 0.5) * contrast + 0.5, 0, 1)
    img = np.clip(img * (1.0 - lift) + lift, 0, 1)   # a touch of film lift in the blacks
    img = vignette(img, vig)
    if ca:
        img = chromatic(img, ca)
    img = grain(img, grain_amount)
    out = (np.clip(srgb(img), 0, 1) * 255.0 + 0.5).astype(np.uint8)
    Image.fromarray(out, "RGB").save(path_out, quality=96)
    return path_out


def depth_of_field(img, depth, focus=None, strength=0.055, levels=4):
    """Defocus by distance, using the depth pass instead of the ray tracer.

    POV-Ray can do this properly, by firing a fan of rays through a finite
    aperture - and it costs what that implies. At f/8-ish with thirteen blur
    samples a feature frame went from thirteen minutes to over forty, which
    across a dozen frames in a set is most of a working day for an effect the
    client would describe as "slightly soft at the front".

    The depth pass already states, per pixel, how far away the geometry is,
    and it renders in under a second because it traces no light. Circle of
    confusion grows with distance from the focal plane, so blending a small
    stack of progressively blurred copies by that distance gives the same
    cue for the cost of a few array operations. It is not a true lens - it
    cannot see what is hidden behind a foreground edge, so it will not bleed
    a background across one the way real bokeh does - but at the depth an
    interior is shot, that difference does not show.
    """
    import numpy as np

    a = np.asarray(img, dtype=np.float64)
    d = np.asarray(depth, dtype=np.float64)
    if d.ndim == 3:
        d = d[..., 0]
    if d.shape != a.shape[:2]:
        raise ValueError(f"depth {d.shape} does not match image {a.shape[:2]}")

    lo, hi = float(d.min()), float(d.max())
    if hi - lo < 1e-9:
        return a
    dn = (d - lo) / (hi - lo)
    if focus is None:
        # focus where the subject is: the median depth over the middle of the
        # frame, which for these views is the wall the camera was aimed at
        h, w = dn.shape
        focus = float(np.median(dn[int(0.25 * h):int(0.75 * h),
                                   int(0.30 * w):int(0.70 * w)]))
    coc = np.clip(np.abs(dn - focus) / max(strength, 1e-6), 0.0, 1.0)

    def blur(x):
        k = np.array([0.25, 0.5, 0.25])
        for axis in (0, 1):
            x = (k[0] * np.roll(x, -1, axis=axis) + k[1] * x
                 + k[2] * np.roll(x, 1, axis=axis))
        return x

    stack, cur = [a], a
    for _ in range(levels):
        for _ in range(2):
            cur = blur(cur)
        stack.append(cur)

    # blend between neighbouring levels so the transition has no visible step
    t = coc * (len(stack) - 1)
    i0 = np.floor(t).astype(int)
    i0 = np.clip(i0, 0, len(stack) - 2)
    f = (t - i0)[..., None] if a.ndim == 3 else (t - i0)
    out = np.zeros_like(a)
    for i in range(len(stack) - 1):
        m = (i0 == i)
        if not m.any():
            continue
        sel = m[..., None] if a.ndim == 3 else m
        out = np.where(sel, stack[i] * (1 - f) + stack[i + 1] * f, out)
    return out
