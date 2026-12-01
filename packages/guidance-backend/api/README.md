# Local voice transcription

LARA can transcribe short English utterances on the machine hosting the guidance API. This is optional and uses the browser’s microphone permission. Live dictation sends short audio segments and returns interim text as the user speaks. Audio is processed in memory and discarded.

1. Install `vosk==0.3.45` in a Python virtual environment.
2. Download and extract [Vosk’s small US English model](https://alphacephei.com/vosk/models/vosk-model-small-en-us-0.15.zip).
3. Set `LARA_VOICE_PYTHON` to the virtual environment’s Python executable and `LARA_VOSK_MODEL` to the extracted model directory.
4. Start `node packages/guidance-backend/api/server.mjs`. The widget uses local transcription when the endpoint reports that the model is configured.

When hosting the widget on a registered application, route `/api/voice/` through the same origin as the app, along with the other LARA API endpoints. Keep the model and Python environment on the API host.
