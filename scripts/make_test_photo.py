"""Generate a synthetic top-down broiler flock photo for analyzer testing."""
from PIL import Image, ImageDraw, ImageFilter
import random

random.seed(42)
W, H = 1200, 800
img = Image.new('RGB', (W, H), (150, 116, 82))  # rice-husk brown

# litter texture
d = ImageDraw.Draw(img)
for _ in range(9000):
    x, y = random.randint(0, W - 1), random.randint(0, H - 1)
    c = random.randint(-28, 28)
    d.point((x, y), fill=(150 + c, 116 + c, 82 + c))

# birds: white/cream ellipses with shadow, varying sizes
def bird(cx, cy, rw, rh):
    ang = random.randint(0, 360)
    # shadow
    sh = Image.new('RGBA', (rw * 3, rh * 3), (0, 0, 0, 0))
    sd = ImageDraw.Draw(sh)
    sd.ellipse([rw // 2 + 6, rh // 2 + 8, rw * 5 // 2 + 6, rh * 5 // 2 + 8], fill=(40, 25, 10, 110))
    sh = sh.rotate(ang, expand=True)
    img.paste(Image.new('RGB', sh.size, (0, 0, 0)), (cx - rw, cy - rh), sh.split()[3])
    # body
    bd = Image.new('RGBA', (rw * 2, rh * 2), (0, 0, 0, 0))
    bdraw = ImageDraw.Draw(bd)
    tone = random.randint(228, 248)
    bdraw.ellipse([4, 4, rw * 2 - 4, rh * 2 - 4], fill=(tone, tone - 6, tone - 18, 255))
    # head dot
    hx = rw // 2
    bdraw.ellipse([rw - hx // 2, 2, rw + hx // 2 + 6, 14], fill=(tone - 22, tone - 28, tone - 40, 255))
    bd = bd.rotate(ang, expand=True)
    img.paste(bd.convert('RGB'), (cx - rw, cy - rh), bd.split()[3])

positions = []
for i in range(34):
    for _try in range(60):
        rw = random.randint(26, 40)
        rh = int(rw * random.uniform(0.72, 0.95))
        cx = random.randint(60, W - 60)
        cy = random.randint(60, H - 60)
        if all((cx - px) ** 2 + (cy - py) ** 2 > (rw + pr + 14) ** 2 for px, py, pr in positions):
            positions.append((cx, cy, rw))
            bird(cx, cy, rw, rh)
            break

img = img.filter(ImageFilter.GaussianBlur(0.6))
img.save('/home/z/my-project/taulcam/scripts/test-flock-photo.jpg', quality=88)
print('saved /home/z/my-project/taulcam/scripts/test-flock-photo.jpg with', len(positions), 'birds')
