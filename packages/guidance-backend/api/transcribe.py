import base64
import json
import sys
from pathlib import Path

from vosk import KaldiRecognizer, Model, SetLogLevel


def process(recognizer, audio_chunks, streaming):
    words = []
    for audio in audio_chunks:
        if recognizer.AcceptWaveform(audio):
            words.append(json.loads(recognizer.Result()).get("text", ""))
        if streaming:
            partial = json.loads(recognizer.PartialResult()).get("partial", "")
            print(json.dumps({"text": " ".join(filter(None, [*words, partial]))}), flush=True)
    words.append(json.loads(recognizer.FinalResult()).get("text", ""))
    print(json.dumps({"text": " ".join(filter(None, words))}), flush=True)


def main():
    SetLogLevel(-1)
    model_path = Path(sys.argv[1])
    model = Model(str(model_path))
    recognizer = KaldiRecognizer(model, 16000)
    if "--wake" in sys.argv[2:] and (model_path / "graph" / "HCLr.fst").is_file():
        names = [name for name in ("lara", "larah", "laura") if model.vosk_model_find_word(name) >= 0]
        if names and all(model.vosk_model_find_word(word) >= 0 for word in ("hey", "[unk]")):
            recognizer.SetGrammar(json.dumps([f"hey {name}" for name in names] + ["[unk]"]))
    streaming = "--stream" in sys.argv[2:]
    chunks = (base64.b64decode(line) for line in sys.stdin.buffer) if streaming else iter(
        lambda: sys.stdin.buffer.read(8000), b""
    )
    process(recognizer, chunks, streaming)


if __name__ == "__main__":
    main()
