import json
import sys

from vosk import KaldiRecognizer, Model, SetLogLevel


def main():
    SetLogLevel(-1)
    recognizer = KaldiRecognizer(Model(sys.argv[1]), 16000)
    words = []
    for audio in iter(lambda: sys.stdin.buffer.read(8000), b""):
        if recognizer.AcceptWaveform(audio):
            words.append(json.loads(recognizer.Result()).get("text", ""))
    words.append(json.loads(recognizer.FinalResult()).get("text", ""))
    print(json.dumps({"text": " ".join(filter(None, words))}))


if __name__ == "__main__":
    main()
