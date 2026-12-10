# Rebuilds assets/packs/<pack>_x5.gif and _x10.gif from assets/packs/<pack>.gif (run from the bot folder):
#   pip install pillow numpy
#   for each pack:  python tools/make_multi_gifs.py assets/packs/epic.gif assets/packs/epic_x10.gif 10 176
#                   python tools/make_multi_gifs.py assets/packs/epic.gif assets/packs/epic_x5.gif 5 220
# Builds the 5x / 10x opening GIFs from a single pack GIF: copies of the animation in a grid,
# each starting a little after the one before (so they flip one by one).
import sys
from PIL import Image, ImageSequence

def build(src, dst, n, tile, stagger=2):
    base = Image.open(src)
    frames = [f.convert('RGB') for f in ImageSequence.Iterator(base)]
    durs = [f.info.get('duration', 70) for f in ImageSequence.Iterator(Image.open(src))]
    small = [f.resize((tile, tile), Image.LANCZOS) for f in frames]
    # soft round mask so each tile's glow fades into the dark background (no hard square edges)
    import numpy as np
    yy, xx = np.mgrid[0:tile, 0:tile]
    u, v = np.abs(xx - tile / 2) / (tile / 2), np.abs(yy - tile / 2) / (tile / 2)
    r = (u ** 4 + v ** 4) ** 0.25  # rounded-square distance: 0 in the middle, 1 at the tile edge
    mask = Image.fromarray((np.clip((1.0 - r) / 0.3, 0, 1) ** 1.5 * 255).astype('uint8'))
    if n == 10: layout = [(c, r) for r in range(2) for c in range(5)]; W, H = 5 * tile, 2 * tile
    else: layout = [(c, 0) for c in range(3)] + [(c + 0.5, 1) for c in range(2)]; W, H = 3 * tile, 2 * tile
    last = len(frames) - 1
    total = last + 1 + stagger * (n - 1)
    out, out_d = [], []
    for t in range(total):
        canvas = Image.new('RGB', (W, H), (5, 5, 7))
        for k, (cx, cy) in enumerate(layout):
            i = max(0, min(last, t - k * stagger))
            canvas.paste(small[i], (int(cx * tile), int(cy * tile)), mask)
        out.append(canvas)
        # the original's long hold on the final card only at the very end
        out_d.append(durs[min(last, t)] if t < total - 1 else durs[last])
        if t < total - 1 and out_d[-1] > 200: out_d[-1] = 70
    pal = [f.quantize(colors=128, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE) for f in out]
    pal[0].save(dst, save_all=True, append_images=pal[1:], duration=out_d, loop=0, optimize=True, disposal=1)
    return sum(out_d)

if __name__ == '__main__':
    src, dst, n, tile = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
    print(dst, build(src, dst, n, tile), 'ms')
