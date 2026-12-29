"""The spoken lines of the film.

  python3 brand/film/voice.py say            records every line anew into voice/
  python3 brand/film/voice.py say e3 h2      only these lines
  python3 brand/film/voice.py check          lets a speech recogniser listen to the finished mix

Needs numpy, scipy, soundfile and sherpa-onnx, and two models from the sherpa-onnx release pages, unpacked into models/
(README.md has the links). The takes are random: a new recording sounds a little different each time.
"""

import difflib
import json
import re
import sys
from pathlib import Path

import numpy as np
import sherpa_onnx
import soundfile as sf
from scipy import signal

HERE = Path(__file__).resolve().parent
SPEECH = HERE / "models/sherpa-onnx-supertonic-3-tts-int8-2026-05-11"
LISTENER = HERE / "models/sherpa-onnx-whisper-small"
SPEAKER = 7  # a calm, clear male voice

# key: (text, pace, pauses). Below 1 the pace is slower. A pause (at, by) makes the gap that ends at this second longer or
# shorter, so that the next words come exactly with their picture. Look at the gaps again after a new recording.
LINES = {
    "a1": ("Bu faturada, üç yüz otuz altı liralık bir hata var.", 0.88, []),
    "a2": ("Beş saniyeniz var. Bulun.", 0.82, []),
    "a3": ("Bulamadınız mı? Şaşırmayın.", 0.80, [(1.17, 0.21)]),
    "b1": ("Çünkü anlaştığınız fiyat, faturada yazmaz.", 0.86, [(1.46, 0.12)]),
    "b2": ("Süte otuz dört buçuk liraya anlaşmıştınız. Otuz altı doksan yazmışlar.", 0.86, [(2.87, 0.20)]),
    "c1": ("Kutu başına iki lira kırk kuruş. Kimse fark etmez.", 0.80, []),
    "c2": ("Ama yüz kırk kutuda, üç yüz otuz altı lira.", 0.90, []),
    "c3": ("Her ay tekrarlanırsa, yılda dört bin otuz iki lira. Tek bir satırdan.", 0.84, [(3.82, -0.13)]),
    "d1": ("Obelus, tedarikçi faturalarınızı satır satır kontrol eder.", 0.93, []),
    "e1": ("E-faturalarınızı yükleyin. Tek tek, ya da yüzlercesini bir arada.", 0.86, [(1.85, 0.12), (2.70, -0.14)]),
    "e2": ("Her faturaya on dört soru sorar.", 0.78, []),
    "e2a": ("Fiyat yüksek mi?", 0.72, []),
    "e2b": ("Aynı fatura iki kez mi kesildi?", 0.84, []),
    "e2c": ("İskonto unutuldu mu?", 0.80, []),
    "e2d": ("Paket küçüldü mü?", 0.76, []),
    "e2e": ("Yeni bir ücret mi eklendi?", 0.78, []),
    "e3": ("Hatayı hesabıyla gösterir. Tedarikçiye gidecek mektubu da yazar.", 0.84, [(2.20, -0.14)]),
    "e4": ("Siz gönderirsiniz. Obelus, paranız dönene kadar takip eder.", 0.90, []),
    "f1": ("Peki ya ödeme, hiç kullanmadığınız bir hesaba gidiyorsa?", 0.87, []),
    "f2": ("Obelus, siz ödemeden önce uyarır.", 0.80, []),
    "g1": ("Tahmin etmez. Yapay zekâ kullanmaz. Faturanın içindeki veriyi okur.", 0.86, [(1.25, 0.08), (2.91, 0.10)]),
    "h1": ("Peki, ücretsiz mi?", 0.76, []),
    "h2": ("Hayır.", 0.70, []),
    "h3": ("Obelus tamamen ücretlidir. Ücretsiz bir sürümü yoktur.", 0.85, []),
    "h4": ("Aylık, yüz lira.", 0.70, []),
    "h5": ("Bulamadığınız o hata, ayda üç yüz otuz altı liraydı.", 0.85, []),
    "i1": ("Obelus. Ödemeden önce, her satırı kontrol edin.", 0.82, []),
}
# How a recogniser may write the numbers.
IN_DIGITS = {
    "a1": "bu faturada 336 liralık bir hata var",
    "a2": "5 saniyeniz var bulun",
    "b2": "süte 34,5 liraya anlaşmıştınız 36,90 yazmışlar",
    "c1": "kutu başına 2 lira 40 kuruş kimse fark etmez",
    "c2": "ama 140 kutuda 336 lira",
    "c3": "her ay tekrarlanırsa yılda 4.032 lira tek bir satırdan",
    "e2": "her faturaya 14 soru sorar",
    "e2b": "aynı fatura 2 kez mi kesildi",
    "h4": "aylık 100 lira",
    "h5": "bulamadığınız o hata ayda 336 liraydı",
}


def plain(text):
    text = text.lower().replace("i̇", "i").replace("zekâ", "zeka")
    return " ".join(re.sub(r"[^\w, .]", "", text).replace(". ", " ").strip(" .,").split())


def likeness(key, heard):
    wanted = [LINES[key][0]] + ([IN_DIGITS[key]] if key in IN_DIGITS else [])
    return max(difflib.SequenceMatcher(None, plain(w), plain(heard)).ratio() for w in wanted)


def load_listener():
    part = lambda name: str(LISTENER / f"small-{name}")
    return sherpa_onnx.OfflineRecognizer.from_whisper(
        encoder=part("encoder.int8.onnx"), decoder=part("decoder.int8.onnx"), tokens=part("tokens.txt"), language="tr", task="transcribe", num_threads=2
    )


def listen(listener, sound, rate):
    silence = lambda seconds: np.zeros(int(rate * seconds), np.float32)
    stream = listener.create_stream()
    stream.accept_waveform(rate, np.concatenate([silence(0.3), sound.astype(np.float32), silence(2)]))
    listener.decode_stream(stream)
    return stream.result.text.strip()


def load_speech():
    part = lambda name: str(SPEECH / name)
    model = sherpa_onnx.OfflineTtsSupertonicModelConfig(
        duration_predictor=part("duration_predictor.int8.onnx"),
        text_encoder=part("text_encoder.int8.onnx"),
        vector_estimator=part("vector_estimator.int8.onnx"),
        vocoder=part("vocoder.int8.onnx"),
        tts_json=part("tts.json"),
        unicode_indexer=part("unicode_indexer.bin"),
        voice_style=part("voice.bin"),
    )
    return sherpa_onnx.OfflineTts(sherpa_onnx.OfflineTtsConfig(model=sherpa_onnx.OfflineTtsModelConfig(supertonic=model, num_threads=2)))


def speak(speech, text, pace):
    config = sherpa_onnx.GenerationConfig()
    config.sid, config.speed, config.num_steps, config.extra = SPEAKER, pace, 12, {"lang": "tr"}
    audio = speech.generate(text, config)
    return trim(np.asarray(audio.samples, np.float32), audio.sample_rate), audio.sample_rate


def trim(sound, rate):
    """Cuts the silence before the first and after the last sound."""
    window = int(0.01 * rate)
    level = np.convolve(np.abs(sound), np.ones(window) / window, "same")
    loud = np.nonzero(level > 0.012 * np.abs(sound).max())[0]
    return sound[max(0, loud[0] - int(0.012 * rate)) : loud[-1] + int(0.05 * rate)]


def move_words(sound, rate, pauses):
    for at, by in sorted(pauses, reverse=True):
        cut, length = int((at - 0.05) * rate), int(abs(by) * rate)
        before, after = sound[: cut if by > 0 else cut - length].copy(), sound[cut:].copy()
        fade = np.linspace(1, 0, int(0.012 * rate))
        before[-len(fade) :] *= fade
        after[: len(fade)] *= fade[::-1]
        sound = np.concatenate([before, np.zeros(length if by > 0 else 0, sound.dtype), after])
    return sound


def say(keys, takes=6):
    """Speaks each line several times and keeps the take that is understood best."""
    speech, listener = load_speech(), load_listener()
    folder = HERE / "voice"
    folder.mkdir(exist_ok=True)
    for key in keys:
        text, pace, pauses = LINES[key]
        best = (-1, None, "")
        for _ in range(takes):
            sound, rate = speak(speech, text, pace)
            heard = listen(listener, sound, rate)
            best = max(best, (likeness(key, heard), sound, heard), key=lambda take: take[0])
            if best[0] > 0.985:
                break
        sound = move_words(best[1], rate, pauses)
        sf.write(folder / f"{key}.flac", sound / np.abs(sound).max() * 0.98, rate, subtype="PCM_16")
        print(f"{key:4} {len(sound) / rate:4.2f} s  understood {best[0]:4.0%}  {best[2]}", flush=True)


def check():
    """Can the voice still be understood under the music?"""
    listener = load_listener()
    starts = json.loads(re.sub(r"(\w+):", r'"\1":', re.search(r"VO = (\{[^}]*\})", (HERE / "cues.js").read_text())[1]))
    mix, rate = sf.read(HERE / "out/mix.wav")
    mix = signal.resample_poly(mix.mean(1), 16000, rate)
    results = []
    for key, start in starts.items():
        length = sf.info(HERE / f"voice/{key}.flac").duration
        heard = listen(listener, mix[int((start - 0.12) * 16000) : int((start + length + 0.12) * 16000)], 16000)
        results.append(likeness(key, heard))
        print(f"{start:6.2f} s  {key:4} {results[-1]:4.0%}  {heard}", flush=True)
    print(f"on average {np.mean(results):.0%}, lowest {min(results):.0%}")


if __name__ == "__main__":
    command, keys = (sys.argv[1:2] or [""])[0], sys.argv[2:]
    if command == "say":
        say(keys or list(LINES))
    elif command == "check":
        check()
    else:
        sys.exit(__doc__)
