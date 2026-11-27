# Draws a 4-panel figure from figdump.mjs output. Each panel is rasterized like the pixel metric: every earcut
# triangle is filled, and the number of triangles that cover a pixel is counted over all features. 1 = normal fill
# (light blue), 2 or more = double fill (dark blue, what a renderer shows at fill-opacity < 1). Outlines: ring edges.
# Panel letters (a)-(d). Saved at 600 dpi PNG (width 17 cm) and as PDF.
# Options (environment): MISFILL=1 marks in red the pixels of panels (b)-(d) whose fill differs from panel (a) by more
# than TOLU grid units (default 4, the tolerance of the pixel metric), LW = outline width (default 0.3),
# SCALE = length of a scale bar in grid units drawn in panel (a) (one grid unit = 1/8 screen pixel of a 512-pixel tile).
# usage: python fig.py <dump.json> <cx> <cy> <halfwidth> <out base> <mode> [halfheight]
# mode 'feature': double fill = two triangles of the same feature (the pixel metric), 'all': of any features
import json, os, sys
import numpy as np
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.collections import LineCollection
from matplotlib.colors import ListedColormap

d = json.load(open(sys.argv[1]))
cx, cy, hw = map(float, sys.argv[2:5])
outb = sys.argv[5]
mode = sys.argv[6]
hwy = float(sys.argv[7]) if len(sys.argv) > 7 else hw
N = 1000  # raster pixels across a panel
NY = int(round(N * hwy / hw))
x0, y0 = cx - hw, cy - hwy
s = N / (2 * hw)
cmap = ListedColormap(['#ffffff', '#a6c8e8', '#1f3f7a'])  # 0, 1, 2+ (blue scale, readable in grey and for CVD)
names = {'reference': 'reference (no simplification)', 'stock': 'stock', 'refine': 'refine', 'refine+snap': 'refine+snap'}

def raster(tris):
    g = np.zeros((NY, N), dtype=np.uint8)
    for t in tris:
        P = [((p[0] - x0) * s, (p[1] - y0) * s) for p in t]
        (ax_, ay), (bx, by), (cx_, cy_) = P
        d_ = (bx - ax_) * (cy_ - ay) - (by - ay) * (cx_ - ax_)
        if d_ == 0:
            continue
        i0 = max(0, int(np.floor(min(ax_, bx, cx_)))); i1 = min(N - 1, int(np.ceil(max(ax_, bx, cx_))))
        j0 = max(0, int(np.floor(min(ay, by, cy_)))); j1 = min(NY - 1, int(np.ceil(max(ay, by, cy_))))
        if i0 > i1 or j0 > j1:
            continue
        X, Y = np.meshgrid(np.arange(i0, i1 + 1) + 0.5, np.arange(j0, j1 + 1) + 0.5)
        w1 = ((bx - X) * (cy_ - Y) - (by - Y) * (cx_ - X)) / d_
        w2 = ((cx_ - X) * (ay - Y) - (cy_ - Y) * (ax_ - X)) / d_
        w3 = 1 - w1 - w2
        m = (w1 > 1e-9) & (w2 > 1e-9) & (w3 > 1e-9)
        sub = g[j0:j1 + 1, i0:i1 + 1]
        sub[m] = np.minimum(sub[m] + 1, 2)
    return g

MISFILL = os.environ.get('MISFILL') == '1'
TOLU = float(os.environ.get('TOLU', 4))
LW = float(os.environ.get('LW', 0.3))
SCALE = float(os.environ.get('SCALE', 0))

def grow(m, k):
    o = m.copy()
    for dy in range(-k, k + 1):
        for dx in range(-k, k + 1):
            sh = np.zeros_like(m)
            ys0, ys1 = max(0, dy), m.shape[0] + min(0, dy)
            xs0, xs1 = max(0, dx), m.shape[1] + min(0, dx)
            sh[ys0:ys1, xs0:xs1] = m[ys0 - dy:ys1 - dy, xs0 - dx:xs1 - dx]
            o |= sh
    return o

W = 6.7  # inches, about 17 cm
refFill = None
fig, axes = plt.subplots(1, 4, figsize=(W, W / 4 * hwy / hw + 0.3))
for k, (ax, p) in enumerate(zip(axes, d['panels'])):
    if mode == 'all':
        g = raster([t for f in p['features'] for t in f['tris']])
    else:
        g = np.zeros((NY, N), dtype=np.uint8)
        for f in p['features']:
            g = np.maximum(g, raster(f['tris']))
    ax.imshow(g, cmap=cmap, vmin=0, vmax=2, extent=(cx - hw, cx + hw, cy + hwy, cy - hwy), interpolation='nearest')
    if MISFILL:
        fill = g > 0
        if k == 0:
            refFill = fill
            kp = max(1, int(round(TOLU * s)))
            refGrow, refShrink = grow(fill, kp), ~grow(~fill, kp)
        else:
            bad = (fill & ~refGrow) | (~fill & refShrink)
            ov = np.zeros((NY, N, 4)); ov[bad] = (0.84, 0.19, 0.12, 1.0)
            ax.imshow(ov, extent=(cx - hw, cx + hw, cy + hwy, cy - hwy), interpolation='nearest')
            print(p['name'], 'misfilled px in panel raster:', int(bad.sum()))
    segs = []
    for f in p['features']:
        for r in f['rings']:
            segs += [[r[i], r[(i + 1) % len(r)]] for i in range(len(r))]
    ax.add_collection(LineCollection(segs, colors='#111111', linewidths=LW))
    ax.set_xlim(cx - hw, cx + hw)
    ax.set_ylim(cy + hwy, cy - hwy)
    ax.set_aspect('equal')
    ax.set_xticks([]); ax.set_yticks([])
    for sp in ax.spines.values():
        sp.set_linewidth(0.5); sp.set_color('#888888')
    if SCALE and k == 0:
        bx, by = cx - hw + 0.06 * hw, cy + hwy - 0.08 * hwy
        ax.plot([bx, bx + SCALE], [by, by], color='#000000', linewidth=1.2, solid_capstyle='butt')
        ax.text(bx, by - 0.04 * hwy, '%g grid units = %g px' % (SCALE, SCALE / 8), fontsize=5, ha='left', va='bottom')
    ax.set_title('(%s) %s' % ('abcd'[k], names[p['name']]), fontsize=7, loc='left', pad=3)
    print(p['name'], 'double-fill px in panel raster:', int((g >= 2).sum()))
plt.subplots_adjust(left=0.005, right=0.995, top=0.9, bottom=0.005, wspace=0.04)
fig.savefig(outb + '.png', dpi=600)
fig.savefig(outb + '.pdf')
print('wrote', outb)
