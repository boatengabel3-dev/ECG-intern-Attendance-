import { useCallback, useEffect, useRef, useState } from "react";
import { sb } from "../supabase";
import { MicIcon, StopSquareIcon } from "./Icons";

function pickRecorderMimeType(): string {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
    "audio/ogg",
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return "";
}

function fmtDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function VoiceAbsenceField({
  value,
  onChange,
  disabled = false,
}: {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
}) {
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mountedRef = useRef(true);

  const stopTracks = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    recorderRef.current = null;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        try {
          recorderRef.current.stop();
        } catch {
          // Ignore stop errors on unmount
        }
      }
      stopTracks();
    };
  }, [stopTracks]);

  const getAuthHeaders = async (): Promise<Record<string, string>> => {
    if (!sb) return {};
    const { data } = await sb.auth.getSession();
    const token = data.session?.access_token;
    return token ? { Authorization: `Bearer ${token}` } : {};
  };

  const transcribeBlob = async (blob: Blob) => {
    if (!mountedRef.current) return;
    if (blob.size < 256) {
      setVoiceError("Recording was too short. Please try again.");
      return;
    }

    setTranscribing(true);
    setVoiceError(null);
    try {
      const headers = await getAuthHeaders();
      const form = new FormData();
      const ext = blob.type.includes("mp4")
        ? "m4a"
        : blob.type.includes("ogg")
          ? "ogg"
          : "webm";
      form.append("audio", blob, `absence-note.${ext}`);
      form.append("language", "en");

      const res = await fetch("/api/transcribe-absence", {
        method: "POST",
        headers,
        body: form,
      });

      const payload = (await res.json().catch(() => null)) as {
        text?: string;
        error?: string;
      } | null;

      if (!mountedRef.current) return;

      if (!res.ok || !payload?.text) {
        setVoiceError(
          payload?.error ?? "Could not transcribe voice note. Please type your reason instead."
        );
        return;
      }

      const merged = value.trim()
        ? `${value.trim()} ${payload.text}`.slice(0, 200)
        : payload.text.slice(0, 200);
      onChange(merged);
    } catch {
      if (mountedRef.current) {
        setVoiceError("Network error while transcribing voice note.");
      }
    } finally {
      if (mountedRef.current) {
        setTranscribing(false);
      }
    }
  };

  const startRecording = async () => {
    if (disabled || recording || transcribing || translating) return;
    setVoiceError(null);

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setVoiceError(
        "Voice transcription requires internet connectivity. You can still type your explanation below while offline."
      );
      return;
    }

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setVoiceError("Audio recording is not supported in this browser.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;
      chunksRef.current = [];

      const mimeType = pickRecorderMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const finalMime = recorder.mimeType || mimeType || "audio/webm";
        const audioBlob = new Blob(chunksRef.current, { type: finalMime });
        chunksRef.current = [];
        stopTracks();
        if (mountedRef.current) {
          setRecording(false);
          void transcribeBlob(audioBlob);
        }
      };

      recorder.start(250);
      setRecording(true);
      setSeconds(0);

      timerRef.current = setInterval(() => {
        setSeconds((prev) => {
          const next = prev + 1;
          if (next >= 60 && recorderRef.current?.state === "recording") {
            recorderRef.current.stop();
          }
          return next;
        });
      }, 1000);
    } catch {
      stopTracks();
      setRecording(false);
      setVoiceError(
        "Microphone access was blocked. Allow microphone permissions or type your reason below."
      );
    }
  };

  const stopRecording = () => {
    if (recorderRef.current && recorderRef.current.state === "recording") {
      recorderRef.current.stop();
    }
  };

  const handleTranslateTwiToEn = async () => {
    const trimmed = value.trim();
    if (!trimmed || translating || transcribing || recording) return;

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setVoiceError("Translation requires an active internet connection.");
      return;
    }

    setTranslating(true);
    setVoiceError(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch("/api/translate-absence", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...headers,
        },
        body: JSON.stringify({ text: trimmed, direction: "twi-to-en" }),
      });

      const payload = (await res.json().catch(() => null)) as {
        text?: string;
        error?: string;
      } | null;

      if (!mountedRef.current) return;
      if (!res.ok || !payload?.text) {
        setVoiceError(payload?.error ?? "Unable to translate explanation.");
        return;
      }
      onChange(payload.text.slice(0, 200));
    } catch {
      if (mountedRef.current) {
        setVoiceError("Network error while translating text.");
      }
    } finally {
      if (mountedRef.current) {
        setTranslating(false);
      }
    }
  };

  return (
    <div className="field-group voice-absence-box">
      <div className="voice-absence-head">
        <label className="field-label" htmlFor="absence-details" style={{ marginBottom: 0 }}>
          Voice Note or Written Explanation (optional)
        </label>

        {!recording ? (
          <button
            type="button"
            className="voice-rec-btn"
            disabled={disabled || transcribing || translating}
            onClick={() => void startRecording()}
          >
            {transcribing ? (
              <>
                <span className="spinner" aria-hidden="true" />
                <span>Transcribing...</span>
              </>
            ) : (
              <>
                <MicIcon />
                <span>Dictate Voice Note</span>
              </>
            )}
          </button>
        ) : (
          <button
            type="button"
            className="voice-rec-btn is-recording"
            onClick={stopRecording}
          >
            <span className="voice-rec-dot" aria-hidden="true" />
            <span>Stop · {fmtDuration(seconds)}</span>
            <StopSquareIcon />
          </button>
        )}
      </div>

      <textarea
        id="absence-details"
        rows={3}
        maxLength={200}
        className="input-control voice-textarea"
        placeholder="Tap Dictate Voice Note to speak your explanation, or type it directly..."
        disabled={disabled || transcribing}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />

      <div className="voice-tools-row">
        <span className="muted mono tabular" style={{ fontSize: 12 }}>
          {value.length}/200 chars
        </span>
        {value.trim().length > 0 && (
          <button
            type="button"
            className="voice-translate-link"
            disabled={disabled || recording || transcribing || translating}
            onClick={() => void handleTranslateTwiToEn()}
          >
            {translating ? "Translating..." : "Translate Twi → English"}
          </button>
        )}
      </div>

      {voiceError && (
        <p className="field-error" style={{ marginTop: 6 }} role="alert">
          {voiceError}
        </p>
      )}
    </div>
  );
}
