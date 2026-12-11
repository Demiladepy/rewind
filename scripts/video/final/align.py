"""Split a voiceover into its script blocks: map cumulative word counts onto speech time, then snap
each boundary to the nearest detected pause."""
import json, re, subprocess, sys

SPRINT = [
    "This is Rewind, an eve extension that makes every change an agent makes undoable.",
    "eve sessions survive crashes, but the world an agent changes doesn't roll back. eve's own docs say an interrupted call may have taken effect, and the model can call it again.",
    "This is the deployed agent, working on a real Linear team. The panel on the right is Rewind's journal.",
    "The demo has two tabs, a sprint board and life admin. Here's the sprint board.",
    "I ask it to cancel every stale issue and leave a comment on each. Rewind records each issue before it's touched, makes the change, and reads it back. The page shows every step in plain words.",
    "Comments notify people, so a review model, Jev, checks them first. It cleared two and asked a person about the third. I approve it.",
    "Six changes, all verified against Linear. Each one is marked undoable or removable.",
    "And then the button that matters: Undo. Rewind walks the journal newest first. If a teammate had edited an issue in the meantime, it would stop and ask before overwriting them.",
    "Everything is back. The statuses are restored exactly and the comments are deleted. Rewind is honest that people may already have seen them.",
    "We tested this on real Linear with the same turns, with and without Rewind. Without it, the agent restored one change out of five, and after a crash it posted the comment twice. With Rewind: exact, and once.",
    "It follows the agent everywhere: Slack, Linear agent sessions, GitHub comments, MCP, subagents, memory of your rules, and a notice after every undo.",
    "All of it is documented, with the code and the evidence behind each feature, and you can install it from its own eve registry.",
    "Rewind. Agents make changes. Rewind makes them undoable.",
]
LIFE = [
    "The same eve agent, now as a personal assistant: calendar, inbox, a budget sheet, files and notes. Every change goes through Rewind.",
    "The data here is simulated. The same adapters work with Google Calendar, Gmail, Sheets and Drive.",
    "First, a question. Reading changes nothing, so the journal on the right stays empty.",
    "Now a real request, with show me first. Rewind puts the conversation in preview: each change is planned and journalled, but nothing is touched yet.",
    "Every change on one card: the dentist from Tuesday to Thursday, two newsletters archived, a draft to Ada. I press Apply all.",
    "Rewind makes each change and reads it back. The journal shows all four, verified. The draft was saved, not sent. Nothing irreversible happened, and the page offers Undo.",
    "One click.",
    "Everything is back where it was: the dentist on Tuesday, the newsletters in the inbox, the draft gone.",
    "Rewind. Agents make changes. Rewind makes them undoable.",
]


def silences(path):
    out = subprocess.run(["ffmpeg", "-hide_banner", "-i", path, "-af", "silencedetect=noise=-38dB:d=0.35", "-f", "null", "-"], capture_output=True, text=True).stderr
    st = [float(x) for x in re.findall(r"silence_start: ([0-9.]+)", out)]
    en = [float(x) for x in re.findall(r"silence_end: ([0-9.]+)", out)]
    dur = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path], capture_output=True, text=True).stdout)
    return list(zip(st, en + [dur] * (len(st) - len(en)))), dur


def align(path, blocks):
    sil, dur = silences(path)
    # speech intervals
    speech, t = [], 0.0
    for a, b in sil:
        if a > t: speech.append((t, a))
        t = b
    if t < dur: speech.append((t, dur))
    total = sum(b - a for a, b in speech)
    words = [len(b.split()) for b in blocks]
    W = sum(words)

    def speech_to_time(s):  # s seconds of speech -> wall time
        acc = 0.0
        for a, b in speech:
            if acc + (b - a) >= s: return a + (s - acc)
            acc += b - a
        return dur

    gaps = [((a + b) / 2, b - a) for a, b in sil if 0 < a and b < dur]
    bounds, cum = [0.0], 0
    used = set()
    for w in words[:-1]:
        cum += w
        est = speech_to_time(total * cum / W)
        # nearest pause, preferring longer ones
        cand = sorted((abs(m - est) - 0.6 * min(L, 1.5), i) for i, (m, L) in enumerate(gaps) if i not in used and m > bounds[-1] + 0.8)
        i = cand[0][1]; used.add(i)
        bounds.append(gaps[i][0])
    bounds.append(dur)
    return [(round(bounds[i], 2), round(bounds[i + 1], 2)) for i in range(len(blocks))], dur


if __name__ == "__main__":
    which, path = sys.argv[1], sys.argv[2]
    blocks = SPRINT if which == "sprint" else LIFE
    wins, dur = align(path, blocks)
    for (a, b), text in zip(wins, blocks):
        print(f"{a:7.2f}-{b:7.2f} ({b - a:5.2f}s)  {text[:70]}")
    json.dump({"duration": dur, "windows": wins}, open(sys.argv[3], "w"))
