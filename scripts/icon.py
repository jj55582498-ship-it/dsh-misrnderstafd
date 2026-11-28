"""生成 dsh-misrnderstafd 的市场图标（GitHub 托管位图，列表要求 png）。"""
from PIL import Image, ImageDraw

S = 512
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# 背景圆角方块
d.rounded_rectangle([24, 24, S - 24, S - 24], radius=96, fill=(243, 232, 255, 255), outline=(124, 58, 237, 255), width=14)

# 对话气泡尾巴
d.polygon([(140, 360), (120, 430), (210, 368)], fill=(243, 232, 255, 255), outline=(124, 58, 237, 255))
d.line([(140, 360), (120, 430), (210, 368), (140, 360)], fill=(124, 58, 237, 255), width=14)

# 三条“被篡改”的线：越往下越歪
d.line([(140, 180), (215, 180)], fill=(124, 58, 237, 255), width=26)
d.line([(240, 180), (300, 172)], fill=(124, 58, 237, 255), width=26)
d.line([(325, 180), (360, 186)], fill=(124, 58, 237, 255), width=26)

d.line([(140, 250), (180, 250)], fill=(167, 139, 250, 255), width=26)
d.line([(205, 250), (320, 238)], fill=(167, 139, 250, 255), width=26)
d.line([(345, 250), (370, 244)], fill=(167, 139, 250, 255), width=26)

d.line([(140, 320), (190, 314)], fill=(192, 132, 252, 255), width=26)
d.line([(215, 320), (330, 334)], fill=(192, 132, 252, 255), width=26)

# 右上角的“改动”标记
d.line([(390, 90), (420, 60)], fill=(192, 132, 252, 255), width=12)
d.line([(420, 100), (455, 80)], fill=(192, 132, 252, 255), width=12)

img.resize((180, 180), Image.LANCZOS).save("assets/icon-180.png")
img.save("assets/icon-512.png")
print("wrote assets/icon-180.png assets/icon-512.png")
