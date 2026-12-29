"""Makes the whole soundtrack: music at 100 beats a minute, effects that follow the picture, and the voice on top.

  python3 brand/film/sound.py     writes out/mix.wav

Needs numpy, scipy and soundfile. Every sound is calculated here, so there are no samples and no foreign music in it.
The numbers in the calls are: when it starts (seconds), how loud, where between left (-1) and right (1), and how much room.
"""

import re
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy import signal

HERE = Path(__file__).resolve().parent
OUT = HERE / "out"
SR = 48000
N = SR * 120
rng = np.random.default_rng(7)
VO = {k: float(v) for k, v in re.findall(r"(\w\d\w?): ([\d.]+)", (HERE / "cues.js").read_text().split("VO = ")[1].split("}")[0])}
music = np.zeros((N + SR * 4, 2))
fx = np.zeros_like(music)
send = np.zeros_like(music)
hz = lambda m: 440 * 2 ** ((m - 69) / 12)
T = lambda d: np.arange(int(d * SR)) / SR


def sos(kind, f, order=2):
    return signal.butter(order, np.array(f) / (SR / 2) if np.ndim(f) else f / (SR / 2), kind, output="sos")


lp = lambda x, f, o=2: signal.sosfilt(sos("low", min(f, SR * 0.45), o), x)
hp = lambda x, f, o=2: signal.sosfilt(sos("high", f, o), x)
bp = lambda x, a, b, o=2: signal.sosfilt(sos("band", (a, b), o), x)
noise = lambda d: rng.standard_normal(int(d * SR))


def add(bus, x, t, g=1.0, pan=0.0, wet=0.0):
    i = int(t * SR)
    x = np.atleast_1d(x)
    if i >= len(bus) or i < 0:
        return
    x = x[: len(bus) - i]
    a = (pan + 1) * np.pi / 4
    st = np.stack([x * np.cos(a), x * np.sin(a)], 1) * 1.414 * g
    bus[i : i + len(x)] += st
    if wet:
        send[i : i + len(x)] += st * wet


def adsr(n, a=0.005, r=0.05):
    e = np.ones(n)
    k = max(1, int(a * SR))
    e[:k] = np.linspace(0, 1, k)
    q = min(n, max(1, int(r * SR)))
    e[-q:] *= np.linspace(1, 0, q)
    return e


# --- drums and effects
def kick():
    t = T(0.42)
    return (
        np.sin(2 * np.pi * (46 * t + (150 - 46) * 0.028 * (1 - np.exp(-t / 0.028)))) * np.exp(-t / 0.13)
        + hp(noise(0.42), 2500) * np.exp(-t / 0.004) * 0.25
    )


def clap():
    t = T(0.3)
    e = sum(np.where(t > d, np.exp(-(t - d) / 0.012), 0) for d in (0, 0.011, 0.022)) + np.where(t > 0.03, np.exp(-(t - 0.03) / 0.075), 0) * 0.8
    return bp(noise(0.3), 900, 5200) * e * 0.7


def hat(o=False):
    d = 0.28 if o else 0.07
    t = T(d)
    return hp(noise(d), 7800) * np.exp(-t / (0.075 if o else 0.016))


def boom(f=38, d=2.2, bright=0.5):
    t = T(d)
    return (
        np.sin(2 * np.pi * (f * t + 95 * 0.05 * (1 - np.exp(-t / 0.05)))) * np.exp(-t / (d * 0.3)) * 1.1
        + lp(noise(d), 900) * np.exp(-t / 0.16) * bright * 1.6
        + hp(noise(d), 1800) * np.exp(-t / 0.02) * bright * 0.5
    )


def tick(f=1900):
    t = T(0.09)
    return (np.sin(2 * np.pi * f * t) + 0.5 * np.sin(2 * np.pi * f * 2.71 * t)) * np.exp(-t / 0.011) + hp(noise(0.09), 3000) * np.exp(
        -t / 0.003
    ) * 0.5


def whoosh(d=0.5, peak=0.6, lo=300, hi=5200):
    n = int(d * SR)
    t = np.linspace(0, 1, n)
    e = np.where(t < peak, (t / peak) ** 2.2, ((1 - t) / (1 - peak)) ** 1.6)
    x = noise(d)
    out = np.zeros(n)
    B = 12
    for i in range(B):
        c = lo * (hi / lo) ** (i / (B - 1))
        pos = np.exp(-((np.log(lo * (hi / lo) ** e) - np.log(c)) ** 2) / 0.18)
        out += bp(x, c * 0.8, min(c * 1.25, 20000)) * pos
    return out * e


def riser(d, lo=200, hi=7000):
    t = np.linspace(0, 1, int(d * SR))
    x = noise(d)
    y = sum(bp(x, c * 0.85, c * 1.18) * np.exp(-((np.log(lo * (hi / lo) ** t) - np.log(c)) ** 2) / 0.25) for c in np.geomspace(lo, hi, 10))
    s = np.sin(2 * np.pi * np.cumsum(110 * 2 ** (2 * t)) / SR) * 0.25
    return (y + s) * t**2.2


def scratch(d, rate=17):
    t = T(d)
    e = np.abs(np.sin(np.pi * rate * t + 1.5 * np.sin(7 * t))) ** 0.7
    return bp(noise(d), 1800, 6500) * e * adsr(len(t), 0.01, 0.04) * 0.6


def marker(d=0.4):
    t = T(d)
    return (bp(noise(d), 700, 2600) * 0.7 + np.sin(2 * np.pi * (1150 * t + 90 * t**2)) * 0.05) * adsr(len(t), 0.03, 0.08)


def stamp():
    t = T(0.5)
    return (
        np.sin(2 * np.pi * (62 * t + 90 * 0.02 * (1 - np.exp(-t / 0.02)))) * np.exp(-t / 0.075) * 1.2
        + lp(noise(0.5), 2200) * np.exp(-t / 0.02) * 0.9
        + hp(noise(0.5), 2500) * np.exp(-t / 0.006) * 0.35
    )


def bell(m, d=1.6, b=1.0):
    t = T(d)
    f = hz(m)
    return sum(
        a * np.sin(2 * np.pi * f * r * t + p) * np.exp(-t / (d * q))
        for r, a, q, p in (
            (1, 0.6, 0.34, 0),
            (2.0, 0.28 * b, 0.22, 0.4),
            (3.01, 0.16 * b, 0.14, 1),
            (4.2, 0.08 * b, 0.08, 2),
            (5.43, 0.05 * b, 0.05, 0.7),
        )
    ) * adsr(len(t), 0.002, 0.1)


def pluck(m, d=0.5, bright=1.0):
    t = T(d)
    f = hz(m)
    mod = np.sin(2 * np.pi * f * 2 * t) * np.exp(-t / 0.06) * 1.8 * bright
    return (
        (np.sin(2 * np.pi * f * t + mod) * 0.8 + 0.22 * np.sin(2 * np.pi * f * 2 * t) * np.exp(-t / 0.05))
        * np.exp(-t / (d * 0.3))
        * adsr(len(t), 0.002, 0.03)
    )


def saw(f, d, det=0.0):
    t = T(d)
    ph = (f * (1 + det) * t + rng.random()) % 1
    dt = f * (1 + det) / SR
    y = 2 * ph - 1
    a = ph < dt
    y[a] -= 2 * ph[a] / dt - (ph[a] / dt) ** 2 - 1
    b = ph > 1 - dt
    q = (ph[b] - 1) / dt
    y[b] -= q * q + 2 * q + 1
    return y


def pad(notes, d, cut=1400, a=0.35, r=0.5):
    n = int(d * SR)
    out = np.zeros((n, 2))
    for m in notes:
        for det, pan in ((-0.0035, -0.7), (0.0, 0.0), (0.004, 0.7)):
            v = lp(saw(hz(m), d, det), cut, 2)
            out[:, 0] += v * (1 - pan) / 2
            out[:, 1] += v * (1 + pan) / 2
    return out / len(notes) * adsr(n, a, r)[:, None]


def add2(bus, x, t, g, wet=0):
    i = int(t * SR)
    x = x[: len(bus) - i]
    bus[i : i + len(x)] += x * g
    send[i : i + len(x)] += x * g * wet


def bass(m, d):
    t = T(d)
    return (lp(saw(hz(m), d), 420) * 0.55 + np.sin(2 * np.pi * hz(m) * t) * 0.75) * adsr(len(t), 0.006, 0.05) * np.exp(-t / (d * 1.6))


def stab(notes, d=0.5):
    return (
        sum(lp(saw(hz(m), d, x), 3600) * 0.5 for m in notes for x in (-0.004, 0.005))
        / len(notes)
        * np.exp(-T(d) / 0.17)
        * adsr(int(d * SR), 0.004, 0.05)
    )


# --- the music
BEAT = 0.6
BAR = 2.4
DARK = [(38, (50, 57, 60, 65)), (34, (46, 53, 58, 62)), (41, (53, 57, 60, 67)), (36, (48, 55, 60, 64))]  # Dm Bb F C
LIGHT = [(41, (53, 57, 60, 67)), (36, (48, 55, 60, 64)), (38, (50, 57, 60, 65)), (34, (46, 53, 58, 62))]  # F C Dm Bb


def groove(start, bars, prog, level=1.0, drums=2, arp=True, bright=1.0, first=0, padlevel=0.16):
    for b in range(bars):
        t0 = start + b * BAR
        root, ch = prog[(b + first) % 4]
        add2(music, pad(ch, BAR + 0.35, 1100 + 900 * bright, 0.12, 0.4), t0, padlevel * level, 0.35)
        for s in range(8):
            t = t0 + s * BEAT / 2
            if drums >= 1 and s % 2 == 1:
                add(music, hat(s == 7), t, 0.10 * level, 0.25)
            if drums >= 2:
                if s in (0, 4) or (s == 7 and b % 2):
                    add(music, kick(), t, 0.62 * level)
                if s in (2, 6):
                    add(music, clap(), t, 0.30 * level, 0, 0.15)
                add(music, hat(), t + BEAT / 4, 0.045 * level, -0.3)
            if s in (0, 3, 4, 6):
                add(music, bass(root + (12 if s == 6 else 0), BEAT * 0.46), t, 0.42 * level)
            if arp:
                for h in range(2):
                    add(
                        music,
                        pluck(ch[(s * 2 + h * 3 + b) % 4] + 12 + (12 if (s + h) % 5 == 4 else 0), 0.42, bright),
                        t + h * BEAT / 4,
                        0.105 * level,
                        0.45 * np.sin(s * 1.9 + h),
                        0.35,
                    )


def chord(t, notes, d=2.6, g=0.3):
    add2(music, pad(notes, d, 2600, 0.01, d * 0.7), t, g, 0.5)
    [add(music, bell(m + 12, 2.2, 0.6), t + i * 0.012, 0.10, (-1) ** i * 0.4, 0.6) for i, m in enumerate(notes)]


def drone(t, d, m=26, g=0.3):
    x = lp(saw(hz(m), d) + saw(hz(m), d, 0.006), 190) * np.linspace(0.35, 1, int(d * SR)) * adsr(int(d * SR), 0.4, 0.08)
    add(music, x, t, g, 0, 0.2)


def heart(t, g=0.5):
    add(fx, boom(44, 0.5, 0.04), t, g)
    add(fx, boom(40, 0.5, 0.03), t + 0.19, g * 0.7)


# 0:00 the game
for t, g, f in ((0.06, 0.55, 44), (1.32, 0.75, 38), (2.5, 0.7, 41)):
    add(fx, boom(f, 2.0, 0.55), t, g, 0, 0.35)
add(fx, whoosh(0.4, 0.85), 0.0, 0.22)
drone(0.1, 10.5)
add(fx, whoosh(0.85, 0.5, 250, 4200), 3.35, 0.42, 0.2, 0.2)
add(fx, boom(60, 0.6, 0.2), 5.12, 0.16, 0, 0.2)
for i in range(5):
    add(fx, tick(2100 if i % 2 == 0 else 1650), 5.6 + i, 0.62, -0.15, 0.35)
    add(fx, tick(1250), 6.1 + i, 0.22 if i < 3 else 0.5, 0.2, 0.2)
for i in range(2, 5):
    heart(5.6 + i, 0.34 + 0.1 * (i - 2))
add(fx, riser(3.0), 7.6, 0.30, 0, 0.15)
add(fx, boom(33, 2.6, 0.9), 10.6, 0.85, 0, 0.5)
add(fx, lp(saw(98, 0.55) + saw(92.5, 0.55), 1500) * adsr(int(0.55 * SR), 0.004, 0.1), 10.6, 0.13, 0, 0.2)
chord(12.1, (50, 57, 62, 65), 2.4, 0.17)
# 0:13 the red pen
groove(14.4, 3, DARK, 0.62, 1, True, 0.5)
add(fx, whoosh(0.7, 0.55), 12.85, 0.30, -0.2, 0.2)
add(fx, whoosh(0.42, 0.7), 16.25, 0.36, -0.5)
add(fx, stamp(), 16.66, 0.22, -0.4)
add(fx, whoosh(0.42, 0.7), 19.2, 0.36, 0.5)
add(fx, stamp(), 19.6, 0.22, 0.4)
add(fx, marker(0.42), 19.48, 0.45, 0.1)
add(fx, scratch(0.3, 9), 20.03, 0.55, 0.4)
add(fx, scratch(0.62, 22), 20.4, 0.42, 0.45)
add(fx, stamp(), 21.0, 0.95, -0.3, 0.45)
add(fx, boom(42, 1.2, 0.2), 21.0, 0.4)
# 0:21 how small things grow
drone(21.6, 4.1, 29, 0.16)
add(fx, boom(52, 1.0, 0.3), 21.95, 0.45, 0, 0.3)
add(fx, whoosh(0.6, 0.2, 250, 3000)[::-1], 23.75, 0.24, 0.4)
add(fx, bell(86, 0.8), 24.25, 0.10, 0.6, 0.5)
for i in range(140):
    add(fx, tick(900 + rng.random() * 1700), 25.8 + rng.random() * 0.95, 0.045, rng.random() * 1.8 - 0.9)
groove(26.4, 1, DARK, 0.45, 1, False, 0.6, 1)
add(fx, boom(36, 1.6, 0.35), 27.2, 0.6, 0, 0.3)
add(fx, stab((50, 57, 62, 65, 69)), 27.2, 0.18, 0, 0.4)
for i in range(12):
    t = 28.98 + i * 0.176
    add(fx, stamp(), t, 0.40 + 0.03 * i, (i % 6) / 3.2 - 0.8, 0.12)
    add(fx, pluck(62 + [0, 2, 3, 5, 7, 8, 10, 12, 14, 15, 17, 19][i], 0.35), t, 0.20 + 0.012 * i, 0, 0.4)
add(fx, riser(2.2, 300, 8000), 29.0, 0.34)
add(fx, boom(33, 3.0, 1.0), 31.2, 1.0, 0, 0.55)
chord(31.2, (53, 57, 60, 65, 69), 3.2, 0.34)
groove(31.2, 2, LIGHT, 0.92, 2, True, 1.0)
add(fx, boom(46, 1.2, 0.4), 32.57, 0.5, 0, 0.3)
# 0:35 the name, with its three notes: the line, a dot, a dot
add(fx, whoosh(0.62, 0.92), 35.42, 0.42, 0, 0.2)
add(fx, whoosh(0.26, 0.5, 900, 6000), 36.0, 0.22)
for t, m, p in ((36.05, 65, 0), (36.44, 72, -0.2), (36.68, 77, 0.2)):
    add(fx, bell(m, 2.6, 0.8), t, 0.42, p, 0.8)
    add(fx, bell(m - 12, 2.0, 0.4), t, 0.2, p, 0.5)
for b in range(3):
    root, ch = LIGHT[b]
    add2(music, pad(ch, 2.75, 1500, 0.3, 0.5), 36.0 + b * 2.4, 0.24, 0.5)
    add(music, bass(root, 2.0), 36.0 + b * 2.4, 0.30)
    [add(music, pluck(ch[i % 4] + 12, 0.6, 0.4), 36.6 + b * 2.4 + i * 0.3, 0.07, 0.4 * (-1) ** i, 0.6) for i in range(6)]
for i in range(11):
    add(fx, tick(1500 + 45 * i), 39.6 + i * 0.2, 0.17, -0.35, 0.3)
add(fx, marker(0.22), 42.0, 0.42, 0)
add(fx, stamp(), 42.12, 0.75, -0.4, 0.4)
# 0:43 what it does
add(fx, riser(1.0), 42.2, 0.22)
groove(43.2, 2, DARK, 0.85, 2)
add(fx, boom(40, 1.6, 0.5), 43.2, 0.5)
for i in range(46):
    add(fx, tick(500 + rng.random() * 500)[:2400], 43.45 + i * 0.074 + 0.86, 0.10, rng.random() * 0.8)
add(fx, boom(34, 2.2, 0.8), 48.0, 0.8, 0, 0.4)
groove(48.0, 1, DARK, 0.55, 1, True, 0.6, 2)
groove(50.4, 5, DARK, 1.0, 2, True, 1.0)
for i in range(5):
    add(fx, whoosh(0.42, 0.75), 50.4 + i * 2.4 - 0.2, 0.34, 0.3, 0.1)
    add(fx, stab((50, 57, 62, 69) if i % 2 == 0 else (46, 53, 58, 65)), 50.4 + i * 2.4 + 0.1, 0.24, 0, 0.3)
for i, m in enumerate((62, 65, 69, 74)):
    add(fx, pluck(m, 0.35, 1.4), 50.75 + i * 0.17, 0.26, -0.2 + 0.2 * i, 0.3)
add(fx, stamp(), 53.95, 1.0, 0.4, 0.4)
add(fx, scratch(0.22, 9), 56.05, 0.5, 0.4)
add(fx, scratch(0.5, 22), 56.2, 0.36, 0.4)
t = T(0.45)
add(fx, np.sin(2 * np.pi * np.cumsum(620 * 2 ** (-1.6 * t / 0.45)) / SR) * adsr(len(t), 0.01, 0.1), 58.3, 0.16, 0.4, 0.3)
add(fx, stamp(), 58.9, 0.4, 0.3)
add(fx, whoosh(0.35, 0.8), 60.7, 0.3, 0.5)
add(fx, stamp(), 61.05, 0.4, 0.4)
add(fx, scratch(0.5, 22), 61.15, 0.36, 0.4)
# 1:02 the letter, and until the money is back
groove(62.4, 2, LIGHT, 0.72, 2, True, 0.8, 0)
add(fx, whoosh(0.7, 0.5), 62.3, 0.34, 0.2)
add(fx, bell(81, 0.9), 63.62, 0.16, 0.4, 0.5)
add(fx, whoosh(0.5, 0.6), 64.45, 0.38)
t = 64.95
while t < 67.3:
    add(fx, tick(2400 + rng.random() * 900)[:1400], t, 0.15, rng.random() * 0.5 - 0.25)
    t += 0.045 + rng.random() * 0.035
groove(67.2, 2, LIGHT, 0.72, 2, True, 0.8, 2)
add(fx, whoosh(1.2, 0.35, 500, 7000), 68.0, 0.42, 0.4, 0.2)
for t, m in ((69.6, 74), (70.45, 77), (71.6, 81)):
    add(fx, bell(m, 1.3), t, 0.34, 0, 0.5)
    add(fx, stamp(), t, 0.22)
add(fx, riser(1.4), 70.4, 0.26)
add(fx, boom(36, 2.6, 0.8), 72.0, 0.85, 0, 0.5)
chord(72.0, (53, 57, 60, 65, 69, 72), 3.4, 0.38)
groove(72.0, 2, LIGHT, 1.0, 2, True, 1.2)
for i in range(40):
    add(fx, bell(84 + [0, 2, 5, 7, 9, 12, 14][rng.integers(7)], 0.7), 72.05 + rng.random() ** 1.4 * 2.6, 0.055, rng.random() * 1.8 - 0.9, 0.6)
# 1:17 the alarm
add(fx, boom(30, 3.2, 1.0), 76.8, 1.0, 0, 0.6)
add(fx, lp(saw(73.4, 2.2) + saw(77.8, 2.2), 900) * np.exp(-T(2.2) / 0.7), 76.8, 0.30, 0, 0.4)
for i in range(6):
    t0 = 77.4 + i * 1.0
    t = T(0.34)
    add(fx, lp(np.sign(np.sin(2 * np.pi * 740 * t)), 2600) * adsr(len(t), 0.01, 0.05), t0, 0.035, -0.3, 0.4)
    add(fx, lp(np.sign(np.sin(2 * np.pi * 587 * t)), 2600) * adsr(len(t), 0.01, 0.05), t0 + 0.42, 0.035, 0.3, 0.4)
drone(76.9, 6.7, 26, 0.30)
[heart(78.0 + i * 1.0, 0.42) for i in range(6)]
for i in range(26):
    add(fx, tick(700 + rng.random() * 3400)[:1500], 79.55 + i * 0.033, 0.17, rng.random() - 0.5)
add(fx, riser(2.4, 250, 8000), 81.2, 0.34)
add(fx, whoosh(0.2, 0.9), 83.45, 0.5)
add(fx, boom(31, 2.8, 1.0), 83.75, 1.0, 0, 0.55)
add(fx, stamp(), 83.75, 0.8)
chord(84.3, (53, 57, 60, 65), 4.4, 0.28)
groove(86.4, 1, LIGHT, 0.5, 1, True, 0.7)
# 1:29 no guessing
groove(88.8, 3, DARK, 0.6, 1, True, 0.7, 1)
add(fx, scratch(0.26, 9), 89.44, 0.55, -0.4)
add(fx, scratch(0.26, 9), 90.74, 0.55, -0.4)
add(fx, marker(0.3), 92.5, 0.5, -0.4)
add(fx, bell(77, 1.2), 92.6, 0.2, -0.2, 0.5)
for i in range(14):
    add(fx, tick(2300 + rng.random() * 900)[:1400], 93.75 + i * 0.057, 0.15, rng.random() * 0.5 - 0.25)
add(fx, tick(1200), 94.6, 0.3)
add(fx, bell(76, 1.6), 94.8, 0.32, 0.3, 0.6)
add(fx, bell(84, 1.6), 94.86, 0.18, 0.3, 0.6)
# 1:36 is it free? No.
[heart(97.0 + i * 0.8, 0.30) for i in range(2)]
add(fx, riser(0.9, 300, 5000), 98.15, 0.20)
add(fx, boom(29, 3.0, 0.45), 99.05, 0.9, 0, 0.45)
add(fx, stamp(), 99.05, 0.8)
drone(100.55, 5.0, 26, 0.26)
add(fx, boom(44, 1.2, 0.3), 100.62, 0.45, 0, 0.3)
[add(music, bass(38, 0.4), 100.8 + i * 0.6, 0.34) for i in range(8)]
[add(music, hat(), 101.1 + i * 0.6, 0.08, 0.2) for i in range(7)]
add(fx, scratch(0.28, 9), 103.12, 0.6, -0.3)
add(fx, riser(2.0, 250, 9000), 103.6, 0.42)
add(fx, boom(31, 2.4, 0.7), 105.6, 1.0, 0, 0.35)
chord(105.6, (53, 57, 60, 65, 69, 72), 3.0, 0.36)
groove(105.6, 3, LIGHT, 1.12, 2, True, 1.3)
for b in range(3):
    [add(fx, stab(tuple(m + 12 for m in LIGHT[b][1])), 105.6 + b * 2.4 + x, 0.15, 0, 0.3) for x in ((0, 1.8) if b == 0 else (0,))]
for i in range(26):
    add(fx, bell(84 + [0, 2, 5, 7, 9, 12][rng.integers(6)], 0.6), 105.65 + rng.random() * 1.8, 0.025, rng.random() * 1.8 - 0.9, 0.6)
for t0, d, a, b in ((108.4, 0.4, 200, 330), (109.0, 1.0, 200, 760)):
    t = T(d)
    add(fx, lp(np.sign(np.sin(2 * np.pi * np.cumsum(a * (b / a) ** (t / d)) / SR)), 2400) * adsr(len(t), 0.02, 0.04), t0, 0.022, 0, 0.2)
add(fx, boom(40, 1.6, 0.6), 110.0, 0.6, 0.3, 0.3)
# 1:53 the end
add(fx, boom(36, 2.6, 0.7), 112.85, 0.8, 0, 0.5)
chord(112.8, (53, 57, 60, 65), 4.0, 0.30)
groove(112.8, 2, LIGHT, 0.66, 1, True, 0.9)
for t, m in ((116.95, 65), (117.28, 72), (117.6, 77)):
    add(fx, bell(m, 3.2, 0.9), t, 0.42, 0, 0.9)
    add(fx, bell(m - 12, 2.6, 0.4), t, 0.2, 0, 0.6)
add(fx, boom(33, 3.0, 0.7), 117.6, 0.9, 0, 0.6)
chord(117.6, (41, 53, 57, 60, 65, 69), 3.2, 0.36)
# --- a room, the voice, and the balance between them
def soften(x):
    """Takes the edge off a sharp s or ş."""
    hiss = signal.sosfiltfilt(sos("band", (5000, 9500), 4), x)
    level = lambda y: np.sqrt(signal.sosfiltfilt(sos("low", 40, 1), y**2).clip(1e-9))
    most = 0.28 * np.percentile(level(x), 95)
    return x - hiss * (1 - np.minimum(1, most / level(hiss)))


t = T(1.9)
ir = np.stack([hp(noise(1.9), 220) * np.exp(-t / 0.42) for _ in range(2)], 1)
ir[: int(0.012 * SR)] = 0
ir /= np.sqrt((ir**2).sum(0))
wet = np.stack([signal.fftconvolve(send[:, c], ir[:, c])[: len(send)] for c in range(2)], 1)
voice = np.zeros(N + SR * 4)
for k, at in VO.items():
    x, sr = sf.read(HERE / f"voice/{k}.flac")
    x = signal.resample_poly(x, 160, 147)
    x = hp(x, 75)
    x = soften(x)
    env = np.sqrt(signal.sosfiltfilt(sos("low", 12), x**2).clip(1e-9))
    g = np.minimum(1, (0.10 / np.maximum(env, 1e-4)) ** 0.55)
    x = x * g
    x /= np.sqrt(np.mean(x[np.abs(x) > 0.01] ** 2))
    x *= 0.13
    n = int(0.006 * SR)
    x[:n] *= np.linspace(0, 1, n)
    x[-n * 3 :] *= np.linspace(1, 0, n * 3)
    i = int(at * SR)
    voice[i : i + len(x)] += x
env = np.sqrt(signal.sosfilt(sos("low", 5, 1), voice**2).clip(0))
duck = np.clip(env / 0.07, 0, 1)
duck = signal.sosfiltfilt(sos("low", 4, 1), duck).clip(0, 1)
room = signal.fftconvolve(voice, ir[:, 0] * np.exp(-t / 0.12))[: len(voice)]
side = lambda d: 10 ** (-d * duck / 20)[:, None]
mix = music * 0.80 * side(10.5) + fx * 0.62 * side(7) + wet * 0.34 * side(9) + voice[:, None] * 2.05 + room[:, None] * 0.10
back = (music * 0.80 * side(10.5) + fx * 0.62 * side(7) + wet * 0.34 * side(9)).mean(1)
fore = voice * 2.05
band = lambda x: bp(x, 300, 4000)
for k, at in VO.items():
    d = sf.info(HERE / f"voice/{k}.flac").duration
    a, b = int(at * SR), int((at + d) * SR)
    v, m = band(fore[a:b]), band(back[a:b])
    on = np.abs(signal.sosfiltfilt(sos("low", 10), np.abs(v))) > 0.01
    print(k, "voice over music %.1f dB" % (20 * np.log10(np.sqrt(np.mean(v[on] ** 2)) / np.sqrt(np.mean(m[on] ** 2)))), end="; ")
print()
fade = np.ones(len(mix))
a, b = int(118.9 * SR), N
fade[a:b] = np.linspace(1, 0, b - a) ** 1.4
fade[b:] = 0
mix = (mix * fade[:, None])[:N]
mix = hp(mix.T, 28).T
p = np.abs(mix).max()
mix = np.tanh(mix / p * 1.9) / np.tanh(1.9) * 0.90
OUT.mkdir(exist_ok=True)
sf.write(OUT / "mix.wav", mix, SR, subtype="PCM_24")
print("peak before", round(float(p), 2), "length", len(mix) / SR)
