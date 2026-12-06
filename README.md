Yes. A more natural GitHub README should be **simple, technical, and student-project style**, without excessive marketing language or emojis.

Use this version:

````markdown
# Sugam Samvaad

## National Real-Time Multilingual Interpretation Portal

Sugam Samvaad is a real-time multilingual speech interpretation system developed to help people communicate when they speak different languages.

The system converts spoken language into text, translates the text into the required language, and provides translated speech output. It also includes context handling and diplomatic risk analysis for formal communication.

## Features

- Real-time speech transcription
- Multilingual speech translation
- Bidirectional interpretation
- Automatic language detection
- Text-to-speech output
- Context-aware interpretation
- Diplomatic risk analysis
- Diplomatic terminology and glossary support
- WebSocket-based real-time communication
- Session authentication

## Supported Languages

The current system supports:

- English
- Hindi
- French
- Spanish
- Arabic
- Russian
- Italian
- Japanese
- German
- Hebrew

## Bidirectional Interpretation

The system can be used for communication between two people speaking different languages.

For example:

```text
Speaker A: English
        ↓
Speech Recognition
        ↓
Translation
        ↓
Hindi Speech
        ↓
Speaker B: Hindi
````

The process also works in the opposite direction.

```text
Speaker B: Hindi
        ↓
Speech Recognition
        ↓
Translation
        ↓
English Speech
        ↓
Speaker A: English
```

## System Workflow

```text
Microphone
    ↓
Audio Capture
    ↓
Voice Activity Detection
    ↓
Speech Recognition
    ↓
Language Detection
    ↓
Context Processing
    ↓
Translation
    ↓
Risk Analysis
    ↓
Translated Text
    ↓
Text-to-Speech
```

## Technologies Used

### Frontend

* React
* Vite
* JavaScript
* CSS
* WebSocket
* Browser Speech Synthesis API

### Backend

* Python
* FastAPI
* WebSocket
* faster-whisper
* Silero VAD
* PyTorch
* ONNX Runtime
* Deep Translator

### Deployment

* GitHub
* Vercel
* Render

## Project Structure

```text
Sugam-Samvad/
│
├── backend/
│   ├── app/
│   │   ├── services/
│   │   │   ├── diplomatic_glossary.py
│   │   │   ├── interpretation.py
│   │   │   ├── risk_detector.py
│   │   │   ├── storage.py
│   │   │   ├── transcription.py
│   │   │   └── translation.py
│   │   │
│   │   └── main.py
│   │
│   ├── requirements.txt
│   └── Dockerfile
│
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   ├── services/
│   │   ├── App.jsx
│   │   ├── App.css
│   │   └── index.css
│   │
│   ├── public/
│   ├── package.json
│   └── ...
│
├── .gitignore
└── README.md
```

## Running the Project Locally

### Backend

Clone the repository:

```bash
git clone https://github.com/aySi2005/Sugam-Samvad.git
cd Sugam-Samvad
```

Create and activate a virtual environment:

```bash
cd backend
python -m venv venv
venv\Scripts\activate
```

Install the dependencies:

```bash
pip install -r requirements.txt
```

Set the session token:

```powershell
$env:DIPLOMAI_SESSION_TOKEN="your-token"
```

Start the backend:

```bash
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

### Frontend

Open another terminal:

```bash
cd frontend
npm install
npm run dev
```

Open the local URL provided by Vite.

## Environment Variables

The backend requires the following environment variable:

```text
DIPLOMAI_SESSION_TOKEN
```

The token should not be committed to the repository.

Local databases, environment files, temporary audio files, and other development files are excluded using `.gitignore`.

## Limitations

* Real-time performance depends on available system resources.
* The Whisper Medium model requires significant memory.
* Speaker diarization is not currently implemented.
* Bidirectional interpretation uses language-based routing.
* Two speakers using the same language cannot currently be reliably distinguished.
* Available text-to-speech voices depend on the browser and operating system.

## Future Improvements

* GPU support for faster inference
* Lower-latency streaming transcription
* Improved multilingual speech recognition
* Improved machine translation
* Better speaker identification
* Offline/private inference
* More diplomatic terminology and context handling
* Production-scale deployment

## Developer

Ayush Singh

## License

This project is developed for academic and research purposes.

```

This version should look much more like a **real student/developer GitHub project README** rather than an AI-generated product description.
```

## Diplomatic portal

The public homepage and Diplomatic Updates directory use attributed announcement metadata. The FastAPI process loads missing archive records into SQLite and checks the MEA listings about every five minutes. The directory rechecks the index every minute and can request a source check with a one-minute cooldown. The site keeps the last loaded list or a bundled official archive visible when the live feed is unavailable. Set `DIPLOMAI_SYNC_UPDATES=false` to run against the archive during offline development.

The featured stories and photo credits are maintained in `frontend/src/data/featuredDiplomacy.js`. The photographs are sourced from PM India, and the stories link to the original publications. MEA announcement pages link to the full statements and the official video briefing archive.

| API | Purpose |
| --- | --- |
| `GET /api/diplomatic-updates/homepage` | Public news sections and source refresh status |
| `POST /api/diplomatic-updates/refresh` | Check the public source listings, subject to the refresh cooldown |
| `GET /api/diplomatic-updates` | Public search, category and country filters, and pagination |
| `GET /api/diplomatic-updates/{id}` | Announcement metadata and official source |
| `POST /api/auth/guest` | Open a temporary workspace without an account |
| `GET /api/analysis/summary` | Workspace-specific metrics, trends and saved statement assessments |
| `POST /api/analysis/reviews` | Analyze and save manually entered wording and an optional translation |

Analysis requests use the bearer token returned on sign-in. The wording rules focus on English, with multilingual checks for numeric changes and selected expressions of obligation or uncertainty. Scores are rule-based indicators. Use the original statement to verify the flagged meaning.

## Meeting workflow and access

Guests and signed-in users can host rooms. Use the room controls to manage transcript storage, guest access, online speech and translation, and the retention period. Turn off online processing for a typed session with same-language text and exact approved glossary matches. The portal shows participants the active policy.

Hosts can reuse a glossary, edit saved translations, and draft minutes from statements that mention decisions, commitments or actions. A correction updates the saved transcript and the room display. Hosts review minutes before making them available under the room’s transcript access setting. Retention removes expired saved statements and clears the room’s approved minutes when source statements expire.

Live recordings, room hosting, and statement reviews work in a guest workspace. The browser keeps its credential in the current tab. Guest workspaces expire after 24 hours, including any rooms they host. Sign in to keep an account history across visits. Room participants receive a separate credential when joining. The preflight microphone test runs on the device. Audible playback uses the browser’s available voices.

If the built-in administrator account is needed, set `DIPLOMAI_ADMIN_PASSWORD` as an environment secret. Existing members with legacy sign-ins can obtain the new credentials by signing in again and rejoining their rooms.
