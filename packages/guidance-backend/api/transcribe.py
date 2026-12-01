import base64
import json
import sys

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
    recognizer = KaldiRecognizer(Model(sys.argv[1]), 16000)
    streaming = "--stream" in sys.argv[2:]
    chunks = (base64.b64decode(line) for line in sys.stdin.buffer) if streaming else iter(
        lambda: sys.stdin.buffer.read(8000), b""
    )
    process(recognizer, chunks, streaming)


if __name__ == "__main__":
    main()
