"""Cut a voiceover-synced 1080p video: title cards and framed, zooming screen shots, each fitted to
its line of the voiceover, plus a music bed that ducks under the voice.
python3 render.py sprint|life"""
import json, os, subprocess, sys

E = os.path.dirname(os.path.abspath(__file__))
V = "/tmp/claude-0/s/443514856547/scratchpad/video"
U = "/root/.claude/uploads/c15b274f-7f23-5133-bff6-3f25fa1fb1ae"
IMG = f"{E}/img"
BG = "0xf6f6f8"
which = sys.argv[1]
rec = lambda d: [os.path.join(f"{V}/{d}", f) for f in os.listdir(f"{V}/{d}") if f.endswith(".webm")][0]

if which == "sprint":
    vo = f"{U}/d75e7c1e-springboard_voicover.mp3"; music = f"{E}/music-sprint.wav"; seed_tail = 2.0
    R, D = rec("rec-sprint"), rec("rec-docs")
    # one entry per voiceover block; a block may hold several shots (weights split its time)
    plan = [
        [("card", "s1")], [("card", "s2")], [("card", "s3")],
        [("shot", R, 2.0, 12.0, "b_tabs", None)],
        [("shot", R, 12.0, 23.9, "b_ask", None)],
        [("shot", R, 23.9, 31.6, "b_review", (400, 470, 1.0, 1.25))],
        [("shot", R, 31.6, 37.6, "b_verified", None)],
        [("shot", R, 37.6, 41.2, "b_undo", (400, 640, 1.0, 1.32), 0.42), ("shot", R, 41.2, 52.3, "b_undo", (720, 450, 1.08, 1.0), 0.58)],
        [("shot", R, 52.3, 59.2, "b_back", None)],
        [("card", "s10")], [("card", "s11")],
        [("shot", D, 0.0, 12.8, "b_docs", None)],
        [("card", "end")],
    ]
else:
    vo = f"{U}/ff9ea79a-lifeadmin.mp3"; music = f"{E}/music-life.wav"; seed_tail = 2.0
    R = rec("rec-life")
    plan = [
        [("card", "l1")],
        [("shot", R, 7.0, 14.0, "l_tab", None)],
        [("shot", R, 20.0, 33.0, "l_ask", None)],
        [("shot", R, 33.0, 56.9, "l_plan", None)],
        [("shot", R, 57.6, 61.4, "l_card", (400, 480, 1.0, 1.32), 1.0, "hold-start")],
        [("shot", R, 61.4, 78.6, "l_apply", None)],
        [("shot", R, 78.6, 81.0, "l_undo", (400, 640, 1.3, 1.3))],
        [("shot", R, 81.0, 99.6, "l_back", None)],
        [("card", "end")],
    ]

wins = json.load(open(f"{E}/{which}.json"))["windows"]
assert len(wins) == len(plan), (len(wins), len(plan))
segs = []
os.makedirs(f"{E}/seg-{which}", exist_ok=True)


def run(args):
    r = subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *args], capture_output=True, text=True)
    if r.returncode: raise SystemExit(r.stderr[-2000:])


def zoom_expr(z, T):
    cx, cy, z0, z1 = z
    F = max(1, int(T * 30))
    ease = f"(0.5-0.5*cos(PI*min(on/{F * 0.55:.1f},1)))"
    zz = f"({z0}+({z1}-{z0})*{ease})"
    x = f"max(0,min(iw-iw/zoom,{cx}-iw/zoom/2))"
    y = f"max(0,min(ih-ih/zoom,{cy}-ih/zoom/2))"
    return f"zoompan=z='{zz}':x='{x}':y='{y}':d=1:s=1360x850:fps=30"


def card(name, T, out):
    F = int(T * 30)
    zp = f"zoompan=z='1+0.035*on/{F}':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s=1920x1080:fps=30"
    run(["-loop", "1", "-framerate", "30", "-t", f"{T:.3f}", "-i", f"{IMG}/{name}.png",
         "-vf", f"scale=2112:1188,{zp},fade=t=in:st=0:d=0.35:color={BG},fade=t=out:st={max(0, T - 0.35):.3f}:d=0.35:color={BG},format=yuv420p",
         "-t", f"{T:.3f}", "-r", "30", "-c:v", "libx264", "-preset", "medium", "-crf", "18", out])


def shot(src, a, b, bg, z, T, out, mode=None):
    L = b - a
    k = T / L
    pre = post = 0.0
    if mode == "hold-start":
        k = 1.0; pre = max(0.0, T - L)
    elif k > 1.35:
        post = T - L * 1.35; k = 1.35
    chain = f"[0:v]trim=start={a}:end={b},setpts=(PTS-STARTPTS)*{k:.4f},fps=30"
    if pre or post:
        chain += f",tpad=start_mode=clone:start_duration={pre:.3f}:stop_mode=clone:stop_duration={post:.3f}"
    chain += f",trim=duration={T:.3f},setpts=PTS-STARTPTS"
    chain += "," + (zoom_expr(z, T) if z else zoom_expr((720, 450, 1.0, 1.04), T))
    fc = (f"{chain},format=rgba[v];[2:v]format=gray,scale=1360:850[m];[v][m]alphamerge[w];"
          f"[1:v][w]overlay=280:150:shortest=1,fade=t=in:st=0:d=0.3:color={BG},fade=t=out:st={max(0, T - 0.3):.3f}:d=0.3:color={BG},format=yuv420p")
    run(["-i", src, "-loop", "1", "-framerate", "30", "-i", f"{IMG}/{bg}.png", "-loop", "1", "-framerate", "30", "-i", f"{IMG}/mask.png",
         "-filter_complex", fc, "-t", f"{T:.3f}", "-r", "30", "-an", "-c:v", "libx264", "-preset", "medium", "-crf", "18", out])


n = 0
for bi, ((w0, w1), shots) in enumerate(zip(wins, plan)):
    T_block = w1 - w0 + (seed_tail if bi == len(plan) - 1 else 0)
    weights = [s[6] if s[0] == "shot" and len(s) > 6 else (s[2] if s[0] == "card" and len(s) > 2 else 1.0) for s in shots]
    tot = sum(weights)
    for s, wt in zip(shots, weights):
        T = T_block * wt / tot
        out = f"{E}/seg-{which}/{n:02d}.mp4"; n += 1
        if s[0] == "card": card(s[1], T, out)
        else: shot(s[1], s[2], s[3], s[4], s[5], T, out, s[7] if len(s) > 7 else None)
        segs.append(out)
        print(f"block {bi + 1:2d}  {T:6.2f}s  {s[0]} {s[1] if s[0] == 'card' else s[4]}", flush=True)

open(f"{E}/seg-{which}/list.txt", "w").write("".join(f"file '{p}'\n" for p in segs))
silent = f"{E}/{which}-video.mp4"
run(["-f", "concat", "-safe", "0", "-i", f"{E}/seg-{which}/list.txt", "-c", "copy", silent])

# Audio: cleaned voice, music bed ducked under it, loudness for YouTube.
final = f"{E}/rewind-{which}-final.mp4"
fc = ("[1:a]highpass=f=80,lowpass=f=12000,acompressor=threshold=-20dB:ratio=3:attack=10:release=200,"
      f"apad=pad_dur={seed_tail + 0.5},asplit=2[vo][key];"
      "[2:a]aecho=0.8:0.8:70|140|260:0.35|0.25|0.15,volume=-13dB[mu];"
      "[mu][key]sidechaincompress=threshold=0.02:ratio=6:attack=40:release=600:makeup=1[duck];"
      "[vo][duck]amix=inputs=2:duration=first:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11[a]")
run(["-i", silent, "-i", vo, "-i", music, "-filter_complex", fc, "-map", "0:v", "-map", "[a]",
     "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-shortest", "-movflags", "+faststart", final])
d = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", final], capture_output=True, text=True).stdout.strip()
print("wrote", final, d, "s")
