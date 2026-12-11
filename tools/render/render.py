"""Ray-trace interior views of the villa with POV-Ray.

    sudo apt-get install -y povray
    python3 tools/render/extract_geometry.py
    python3 tools/render/render.py --out-dir renders
"""
import argparse, os, subprocess, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

VIEWS = [
    ("majlis-ground",   "ground", "majlis",  dict(eye=(0.93, 0.93), target=(0.25, 0.15), angle=66)),
    ("living-ground",   "ground", "living",  dict(eye=(0.15, 0.10), target=(0.80, 0.93), angle=66)),
    ("kitchen-ground",  "ground", "kitchen", dict(eye=(0.92, 0.17), target=(0.28, 0.88), angle=70)),
    ("master-first",    "first",  "master",  dict(eye=(0.14, 0.90), target=(0.83, 0.12), angle=64)),
    ("bedroom2-first",  "first",  "bed2",    dict(eye=(0.87, 0.90), target=(0.18, 0.12), angle=62)),
]

# One shot per feature wall, squared up on the panel. The camera is derived
# from the panel itself rather than hand-placed, so these follow the geometry
# when the plot changes instead of needing to be re-aimed.
FEATURE_VIEWS = [
    ("fw-majlis-ground", "ground", "majlis", {}),
    ("fw-living-ground", "ground", "living", {}),
    ("fw-dining-ground", "ground", "dining", {}),
    ("fw-master-first",  "first",  "master", {}),
    ("fw-bed4-first",    "first",  "bed4",   {}),
    ("fw-bed2-first",    "first",  "bed2",   {}),
    ("fw-bed3-first",    "first",  "bed3",   {}),
]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out-dir", default="renders")
    ap.add_argument("--width", type=int, default=1400)
    ap.add_argument("--height", type=int, default=900)
    ap.add_argument("--only", default=None, help="render a single view by name")
    ap.add_argument("--features-only", action="store_true",
                    help="render just the feature-wall views")
    ap.add_argument("--exposure", type=float, default=None,
                    help="tone-mapping exposure; omitted means meter each frame")
    args = ap.parse_args()

    import scene, post
    os.makedirs(args.out_dir, exist_ok=True)
    queue = ([(n, lv, rm, c, scene.camera_for) for n, lv, rm, c in VIEWS] +
             [(n, lv, rm, c, scene.feature_camera) for n, lv, rm, c in FEATURE_VIEWS])
    if args.features_only:
        queue = [q for q in queue if q[4] is scene.feature_camera]
    for name, level, room, cam, camfn in queue:
        if args.only and args.only != name:
            continue
        pov = os.path.join(args.out_dir, f"{name}.pov")
        hdr = os.path.join(args.out_dir, f"{name}.hdr")
        png = os.path.join(args.out_dir, f"render-{name}.png")
        scene.emit(level, camfn(level, room, **cam), pov)
        t0 = time.time()

        # The depth pass costs about a second, because it traces no light,
        # and it is what pays for defocus. Asking POV-Ray for a real aperture
        # instead took one feature frame from thirteen minutes to over forty.
        depth = None
        try:
            import depthpass
            dpov = os.path.join(args.out_dir, f"{name}-depth.pov")
            dhdr = os.path.join(args.out_dir, f"{name}-depth.hdr")
            with open(pov) as fh:
                open(dpov, "w").write(depthpass.to_depth(fh.read()))
            dr = subprocess.run(["povray", f"+I{dpov}", f"+O{dhdr}",
                                 f"+W{args.width}", f"+H{args.height}",
                                 "+A0.3", "-D", "+Q9", "+FH"],
                                capture_output=True, text=True)
            if dr.returncode == 0:
                depth = post.read_hdr(dhdr)[..., 0]
            else:
                print(f"{name}: depth pass failed, rendering without defocus",
                      flush=True)
        except Exception as exc:                      # depth is an extra, not a gate
            print(f"{name}: no depth pass ({exc})", flush=True)

        # render linear HDR, then tone map: clipping to 8 bit in the renderer
        # throws away every highlight the grade needs
        r = subprocess.run(["povray", f"+I{pov}", f"+O{hdr}",
                            f"+W{args.width}", f"+H{args.height}",
                            "+A0.3", "-D", "+Q9", "+AM2", "+R2", "+FH"],
                           capture_output=True, text=True)
        if r.returncode:
            print(f"{name}: FAILED in {time.time() - t0:.0f}s", flush=True)
            print(r.stderr[-800:], file=sys.stderr)
            continue
        # A feature wall is mostly high-frequency detail - battens at 46 mm,
        # stone coursing - and lens chromatic aberration lands squarely on it,
        # fringing every batten edge red and cyan until the wall reads as moire
        # rather than timber. These frames are about that detail, so they get a
        # cleaner lens and less grain.
        feat = camfn is scene.feature_camera
        post.grade(hdr, png, exposure=args.exposure, temp=1.03,
                   bloom_strength=0.07 if feat else 0.09,
                   grain_amount=0.0014 if feat else 0.0026,
                   vig=0.18 if feat else 0.24,
                   contrast=1.16 if feat else 1.14,
                   ca=0.06 if feat else 0.30,
                   # a wall of dark grooves pulls the auto-meter up and
                   # bleaches the oak to cream; meter these lower so the
                   # timber keeps its value
                   meter_target=0.46 if feat else 0.60,
                   # the panel is centred in frame by construction, so this
                   # box lands on it in every feature view
                   meter_box=(0.20, 0.20, 0.80, 0.62) if feat else None,
                   dof_depth=depth, dof_strength=0.60)
        print(f"{name}: ok in {time.time() - t0:.0f}s -> {png}", flush=True)


if __name__ == "__main__":
    main()
