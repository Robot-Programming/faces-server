"""Generates the pre-generated library of eye-pair bitmaps, drawn
procedurally from exact measurements (in "pt", a 256x128 reference
canvas) given directly by the user, scaled up by SCALE for a higher
working resolution:

  BG (reference canvas)            256 x 128 pt
  Eyebrows bbox (both, combined)    230 x 30 pt
  Pupil diameter                    25 pt
  Eye bulb diameter                 85 pt
  Both bulbs bbox (combined)        201 x 85 pt
  Eyebrows bbox center vs BG center Y: -45 pt (above center)
  Each bulb center vs BG center     X: +/-55 pt
  Pupil offset from bulb center     20 pt, in each cardinal direction

Layers, each independently controlled and always kept visually distinct:
  A = eyelid openness (A1 35%, A2 70%, A3 100% of the bulb visible,
      as a horizontal band mask over the full circle).
  B = eyebrow (B1 preoccupato, B2 arrabbiato, B3 neutro): a smooth arc
      drawn within the fixed eyebrows bbox, tilted per variant. Its
      bbox is positioned using the fixed measurements above, so it
      never overlaps the bulb regardless of the eyelid variant.
  C = pupil position (C1 destra, C2 sinistra, C3 basso, C4 alto,
      C5 centro): filled circle at the exact given offset from the
      bulb's center, clipped to the eyelid mask.
"""
import itertools
import json
import os

from PIL import Image, ImageDraw

OUT_DIR = os.path.join(os.path.dirname(__file__), "..", "static", "bitmaps")

SCALE = 4  # working resolution = 4x the 256x128 "pt" reference canvas

BG_SIZE = (256 * SCALE, 128 * SCALE)
BULB_DIAMETER = 85 * SCALE
BULB_RADIUS = BULB_DIAMETER / 2
PUPIL_DIAMETER = 25 * SCALE
PUPIL_RADIUS = PUPIL_DIAMETER / 2
PUPIL_OFFSET = 20 * SCALE
BULB_CENTER_DX = 55 * SCALE  # each bulb's center, +/- from BG center X
BROW_BBOX = (230 * SCALE, 30 * SCALE)  # combined width, height
BROW_CENTER_DY = -45 * SCALE  # above BG center

BG_CENTER = (BG_SIZE[0] / 2, BG_SIZE[1] / 2)
LEFT_EYE_CENTER = (BG_CENTER[0] - BULB_CENTER_DX, BG_CENTER[1])
RIGHT_EYE_CENTER = (BG_CENTER[0] + BULB_CENTER_DX, BG_CENTER[1])

EYELID_VISIBLE_FRACTION = {
    "A1": 0.75,
    "A2": 0.90,
    "A3": 1.00,
}

PUPIL_OFFSETS = {
    "C1": (PUPIL_OFFSET, 0),  # destra
    "C2": (-PUPIL_OFFSET, 0),  # sinistra
    "C3": (0, PUPIL_OFFSET),  # basso
    "C4": (0, -PUPIL_OFFSET),  # alto
    "C5": (0, 0),  # centro
}

BROW_VARIANTS = ("B1", "B2", "B3")  # preoccupato, arrabbiato, neutro


def _bulb_mask(center, visible_fraction):
    """White-on-black mask of the visible part of the eye bulb: a full
    circle of BULB_DIAMETER, cropped from the bottom by visible_fraction
    (1.0 = whole circle, less = only the bottom band is kept)."""
    mask = Image.new("L", BG_SIZE, 0)
    draw = ImageDraw.Draw(mask)
    cx, cy = center
    bbox = [cx - BULB_RADIUS, cy - BULB_RADIUS, cx + BULB_RADIUS, cy + BULB_RADIUS]
    draw.ellipse(bbox, fill=255)

    if visible_fraction < 1.0:
        visible_h = BULB_DIAMETER * visible_fraction
        cutoff = cy + BULB_RADIUS - visible_h  # rows above this are hidden
        draw.rectangle([cx - BULB_RADIUS, cy - BULB_RADIUS, cx + BULB_RADIUS, cutoff], fill=0)

    return mask


def _eyebrow_points(cx, cy, side, brow_variant, n=24):
    """Smooth concave-down arc (shallow frown shape), one per eye, each
    spanning half of BROW_BBOX's combined width, centered on its own
    eye's X center. side: 'left' or 'right' eyebrow; outer = away from
    the nose."""
    is_left = side == "left"
    half_w = BROW_BBOX[0] / 4 * 0.7  # shortened: leaves a gap between the two
    half_h = BROW_BBOX[1] / 2

    outer_x = cx - half_w if is_left else cx + half_w
    inner_x = cx + half_w if is_left else cx - half_w

    if brow_variant == "B1":  # preoccupato: outer end raised, inner end lowered
        outer_y, inner_y = cy - half_h * 0.35, cy + half_h * 0.45
        arch = half_h * 0.55
    elif brow_variant == "B2":  # arrabbiato: outer end lowered, inner end raised
        outer_y, inner_y = cy + half_h * 0.45, cy - half_h * 0.35
        arch = half_h * 0.55
    else:  # B3 neutro: level ends, shallow arch, positioned a bit higher
        outer_y = inner_y = cy - half_h * 0.3
        arch = half_h * 0.7

    points = []
    for i in range(n + 1):
        t = i / n
        x = outer_x + (inner_x - outer_x) * t
        base_y = outer_y + (inner_y - outer_y) * t
        y = base_y - arch * (4 * t * (1 - t))
        points.append((x, y))
    return points


def _eyebrow_mask(brow_variant):
    mask = Image.new("L", BG_SIZE, 0)
    draw = ImageDraw.Draw(mask)
    brow_y = BG_CENTER[1] + BROW_CENTER_DY

    stroke_width = max(3, round(28 * SCALE / 4))
    for side, eye_cx in (("left", LEFT_EYE_CENTER[0]), ("right", RIGHT_EYE_CENTER[0])):
        points = _eyebrow_points(eye_cx, brow_y, side, brow_variant)
        draw.line(points, fill=255, width=stroke_width, joint="curve")

    return mask


def _pupil_layer(pupil_key, eyelid_mask):
    ox, oy = PUPIL_OFFSETS[pupil_key]
    layer = Image.new("L", BG_SIZE, 0)
    draw = ImageDraw.Draw(layer)
    for cx, cy in (LEFT_EYE_CENTER, RIGHT_EYE_CENTER):
        px, py = cx + ox, cy + oy
        draw.ellipse(
            [px - PUPIL_RADIUS, py - PUPIL_RADIUS, px + PUPIL_RADIUS, py + PUPIL_RADIUS],
            fill=255,
        )
    return Image.composite(layer, Image.new("L", BG_SIZE, 0), eyelid_mask)


def generate_variation(eyelid_key, brow_key, pupil_key):
    visible_fraction = EYELID_VISIBLE_FRACTION[eyelid_key]

    bulb_mask = Image.new("L", BG_SIZE, 0)
    for center in (LEFT_EYE_CENTER, RIGHT_EYE_CENTER):
        bulb_mask.paste(
            _bulb_mask(center, visible_fraction), (0, 0), _bulb_mask(center, visible_fraction)
        )

    pupil_layer = _pupil_layer(pupil_key, bulb_mask)
    bulb_minus_pupil = Image.composite(Image.new("L", BG_SIZE, 0), bulb_mask, pupil_layer)

    brow_mask = _eyebrow_mask(brow_key)

    canvas = Image.new("L", BG_SIZE, 0)
    canvas.paste(bulb_minus_pupil, (0, 0), bulb_minus_pupil)
    canvas.paste(brow_mask, (0, 0), brow_mask)

    return canvas.convert("1")


def generate_all(limit=None):
    os.makedirs(OUT_DIR, exist_ok=True)
    manifest = []
    combos = itertools.product(EYELID_VISIBLE_FRACTION, BROW_VARIANTS, PUPIL_OFFSETS)
    for i, (eyelid_key, brow_key, pupil_key) in enumerate(combos):
        if limit and i >= limit:
            break
        img = generate_variation(eyelid_key, brow_key, pupil_key)
        filename = f"eye_{i:04d}.png"
        img.save(os.path.join(OUT_DIR, filename))
        manifest.append(
            {
                "id": filename,
                "eyelid": eyelid_key,
                "brow": brow_key,
                "pupil": pupil_key,
            }
        )

    with open(os.path.join(OUT_DIR, "manifest.json"), "w") as f:
        json.dump(manifest, f, indent=2)

    return manifest


if __name__ == "__main__":
    items = generate_all()
    print(f"Generated {len(items)} bitmaps in {OUT_DIR}")
