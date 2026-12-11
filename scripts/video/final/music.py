"""An original ambient bed: warm pad chords, a soft arpeggio and a sub bass. No samples.
python3 music.py <seconds> <out.wav> [seed]"""
import sys, wave
import numpy as np

SR = 48000
dur = float(sys.argv[1]); out = sys.argv[2]; seed = int(sys.argv[3]) if len(sys.argv) > 3 else 7
rng = np.random.default_rng(seed)
N = int(dur * SR); t = np.arange(N) / SR
hz = lambda m: 440.0 * 2 ** ((m - 69) / 12)

# Cmaj9 · Am9 · Fmaj9 · G6/9, two bars each at 70 bpm
bar = 4 * 60 / 70
chords = [[48, 55, 59, 62, 64], [45, 52, 55, 59, 60], [41, 48, 52, 55, 57], [43, 50, 55, 57, 59]]
chord_len = 2 * bar
L = np.zeros(N); R = np.zeros(N)

def env(start, length, attack, release):
    e = np.zeros(N)
    i0, i1 = int(start * SR), min(N, int((start + length + release) * SR))
    if i0 >= N: return e
    x = (np.arange(i0, i1) / SR) - start
    a = np.clip(x / attack, 0, 1); a = 0.5 - 0.5 * np.cos(np.pi * a)
    r = np.clip((start + length + release - (np.arange(i0, i1) / SR)) / release, 0, 1); r = 0.5 - 0.5 * np.cos(np.pi * r)
    e[i0:i1] = np.minimum(a, r)
    return e

k = 0; s = 0.0
while s < dur:
    ch = chords[k % 4]
    e = env(s, chord_len, 2.2, 2.6)
    idx = e > 0
    for j, m in enumerate(ch):
        f = hz(m + 12)
        for d, pan in ((-0.0018, 0.35), (0.0, 0.5), (0.0021, 0.65)):
            ph = rng.uniform(0, 2 * np.pi)
            w = np.sin(2 * np.pi * f * (1 + d) * t[idx] + ph) + 0.18 * np.sin(4 * np.pi * f * (1 + d) * t[idx] + ph)
            g = 0.055 / (1 + 0.15 * j)
            L[idx] += w * e[idx] * g * (1 - pan); R[idx] += w * e[idx] * g * pan
    # sub bass on the root
    sub = np.sin(2 * np.pi * hz(ch[0] - 12) * t[idx]) * e[idx] * 0.10
    L[idx] += sub; R[idx] += sub
    # arpeggio: eighth notes, sparse, chord tones an octave up
    step = bar / 8
    for n in range(int(chord_len / step)):
        if rng.random() < 0.45: continue
        st = s + n * step
        if st >= dur: break
        m = ch[rng.integers(1, len(ch))] + 24
        i0 = int(st * SR); i1 = min(N, i0 + int(1.4 * SR))
        x = np.arange(i1 - i0) / SR
        note = (np.sin(2 * np.pi * hz(m) * x) + 0.25 * np.sin(4 * np.pi * hz(m) * x)) * np.exp(-x / 0.45) * (1 - np.exp(-x / 0.004)) * 0.045
        pan = 0.3 if n % 2 else 0.7
        L[i0:i1] += note * (1 - pan); R[i0:i1] += note * pan
    s += chord_len; k += 1

def lowpass(x, fc):
    X = np.fft.rfft(x); f = np.fft.rfftfreq(len(x), 1 / SR)
    X *= 1 / np.sqrt(1 + (f / fc) ** 4)
    return np.fft.irfft(X, len(x))

L = lowpass(L, 2400); R = lowpass(R, 2400)
fade = np.minimum(np.clip(t / 2.5, 0, 1), np.clip((dur - t) / 4.0, 0, 1))
L *= fade; R *= fade
peak = max(np.abs(L).max(), np.abs(R).max()) or 1
st = (np.stack([L, R], 1) / peak * 0.5 * 32767).astype(np.int16)
with wave.open(out, "wb") as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(st.tobytes())
print(out, f"{dur:.1f}s")
