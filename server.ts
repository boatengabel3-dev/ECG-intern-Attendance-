import express, { type NextFunction, type Request, type Response } from "express";
import fs from "node:fs";
import path from "node:path";
import multer from "multer";

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === "production";
const ROOT_DIR = import.meta.dirname;
const DIST_DIR = path.resolve(ROOT_DIR, "dist");

const GROQ_TRANSCRIBE_URL = "https://api.groq.com/openai/v1/audio/transcriptions";
const GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions";

const ALLOWED_AUDIO_MIMES = new Set([
  "audio/webm",
  "audio/ogg",
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "audio/mpeg",
  "audio/mp3",
  "audio/mp4",
  "audio/m4a",
  "audio/x-m4a",
  "audio/aac",
  "audio/flac",
  "video/webm",
  "application/octet-stream",
]);

function readEnv(name: string): string {
  return (process.env[name] ?? "").trim();
}

function getSupabaseConfig(): { url: string; anonKey: string } | null {
  const url = readEnv("SUPABASE_URL") || readEnv("VITE_SUPABASE_URL");
  const anonKey =
    readEnv("SUPABASE_ANON_KEY") || readEnv("VITE_SUPABASE_ANON_KEY");
  if (
    /^https?:\/\//i.test(url) &&
    !url.includes("YOUR-PROJECT") &&
    anonKey.length > 0 &&
    anonKey !== "your-anon-key"
  ) {
    return { url: url.replace(/\/+$/, ""), anonKey };
  }
  return null;
}

async function verifyAuthenticatedUser(req: Request): Promise<boolean> {
  const sbConfig = getSupabaseConfig();
  if (!sbConfig) {
    // Allow preview mode when Supabase is not configured in environment
    return true;
  }

  const authHeader = req.headers.authorization ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  if (!match) return false;
  const token = match[1].trim();
  if (!token) return false;

  try {
    const userRes = await fetch(`${sbConfig.url}/auth/v1/user`, {
      method: "GET",
      headers: {
        apikey: sbConfig.anonKey,
        Authorization: `Bearer ${token}`,
      },
    });
    return userRes.ok;
  } catch {
    return false;
  }
}

function inferAudioFilename(mimeType: string, originalName?: string): string {
  const base = (mimeType.split(";")[0] ?? "").trim().toLowerCase();
  if (base.includes("webm")) return "absence-note.webm";
  if (base.includes("ogg")) return "absence-note.ogg";
  if (base.includes("wav")) return "absence-note.wav";
  if (base.includes("mp4") || base.includes("m4a") || base.includes("aac")) {
    return "absence-note.m4a";
  }
  if (base.includes("mpeg") || base.includes("mp3")) return "absence-note.mp3";
  if (base.includes("flac")) return "absence-note.flac";
  const ext = path.extname(originalName ?? "").replace(/[^a-zA-Z0-9.]/g, "");
  return ext ? `absence-note${ext}` : "absence-note.webm";
}

function compactReasonText(raw: string): string {
  const normalized = raw.replace(/\s+/g, " ").trim();
  if (normalized.length <= 200) return normalized;
  const sliced = normalized.slice(0, 197).trimEnd();
  const lastSpace = sliced.lastIndexOf(" ");
  return (lastSpace > 140 ? sliced.slice(0, lastSpace) : sliced) + "...";
}

async function translateAbsenceWithGroq(
  apiKey: string,
  text: string,
  direction: "twi-to-en" | "en-to-twi"
): Promise<string> {
  const prompt =
    direction === "en-to-twi"
      ? "Translate the following ECG intern attendance absence reason from English into clear, polite Asante Twi. Return only the translated sentence without quotes or extra notes."
      : "Translate the following ECG intern attendance absence reason from Twi (or mixed Twi/English) into concise, professional English (max 200 characters). Return only the translated sentence without quotes or extra notes.";

  const res = await fetch(GROQ_CHAT_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "llama-3.3-70b-versatile",
      temperature: 0.2,
      max_tokens: 180,
      messages: [
        { role: "system", content: prompt },
        { role: "user", content: text },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(errText || `Translation failed (${res.status}).`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const output = data.choices?.[0]?.message?.content?.trim() ?? "";
  return compactReasonText(output.replace(/^["']|["']$/g, ""));
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 8 * 1024 * 1024,
    files: 1,
  },
});

async function startServer() {
  if (!IS_PROD) {
    try {
      const { loadEnv } = await import("vite");
      const loaded = loadEnv("development", ROOT_DIR, "");
      for (const [k, v] of Object.entries(loaded)) {
        if (!process.env[k] && v) process.env[k] = v;
      }
    } catch {
      // Ignore if Vite env loader is unavailable
    }
  }

  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "32kb" }));

  app.post(
    "/api/transcribe-absence",
    upload.single("audio"),
    async (req: Request, res: Response) => {
      const authed = await verifyAuthenticatedUser(req);
      if (!authed) {
        res.status(401).json({ error: "Please sign in again to use voice dictation." });
        return;
      }

      const apiKey = readEnv("GROQ_API_KEY");
      if (!apiKey) {
        res.status(503).json({
          error:
            "GROQ_API_KEY is not configured in server secrets yet. Add it in Secrets to enable voice transcription.",
        });
        return;
      }

      const file = req.file;
      if (!file || !file.buffer || file.buffer.length === 0) {
        res.status(400).json({ error: "No audio recording received." });
        return;
      }

      const baseMime = (file.mimetype.split(";")[0] ?? "").trim().toLowerCase();
      if (!ALLOWED_AUDIO_MIMES.has(baseMime) && !baseMime.startsWith("audio/")) {
        res.status(400).json({ error: "Unsupported audio format." });
        return;
      }

      const languageMode =
        typeof req.body?.language === "string" ? req.body.language.trim() : "en";

      try {
        const form = new FormData();
        const filename = inferAudioFilename(file.mimetype, file.originalname);
        const blob = new Blob([new Uint8Array(file.buffer)], {
          type: baseMime || "audio/webm",
        });

        form.append("file", blob, filename);
        form.append("model", "whisper-large-v3-turbo");
        form.append("response_format", "json");
        form.append(
          "prompt",
          "Electricity Company of Ghana intern absence explanation: sick leave, hospital appointment, official assignment, family emergency, transport delay."
        );
        if (languageMode === "en") {
          form.append("language", "en");
        }

        const groqRes = await fetch(GROQ_TRANSCRIBE_URL, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
          },
          body: form,
        });

        if (!groqRes.ok) {
          const detail = await groqRes.text().catch(() => "");
          res.status(502).json({
            error:
              groqRes.status === 401
                ? "Groq API key was rejected. Check your GROQ_API_KEY secret."
                : `Voice transcription failed (${groqRes.status}).`,
            detail: detail.slice(0, 200),
          });
          return;
        }

        const payload = (await groqRes.json()) as { text?: string };
        const rawText = (payload.text ?? "").replace(/\s+/g, " ").trim();
        if (!rawText) {
          res.status(422).json({
            error:
              "No clear speech was detected in that recording. Please speak closer to the microphone and try again.",
          });
          return;
        }

        const compact = compactReasonText(rawText);
        res.json({ text: compact, rawText });
      } catch {
        res.status(500).json({
          error: "Unable to process voice note right now. Please try again.",
        });
      }
    }
  );

  app.post("/api/translate-absence", async (req: Request, res: Response) => {
    const authed = await verifyAuthenticatedUser(req);
    if (!authed) {
      res.status(401).json({ error: "Please sign in again to translate text." });
      return;
    }

    const apiKey = readEnv("GROQ_API_KEY");
    if (!apiKey) {
      res.status(503).json({
        error:
          "GROQ_API_KEY is not configured in server secrets yet. Add it in Secrets to enable translation.",
      });
      return;
    }

    const rawInput = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    const direction =
      req.body?.direction === "en-to-twi" ? "en-to-twi" : "twi-to-en";

    if (!rawInput) {
      res.status(400).json({ error: "Enter or dictate an absence explanation first." });
      return;
    }
    if (rawInput.length > 1000) {
      res.status(400).json({ error: "Text is too long to translate." });
      return;
    }

    try {
      const translated = await translateAbsenceWithGroq(
        apiKey,
        rawInput,
        direction
      );
      if (!translated) {
        res.status(502).json({ error: "Translation returned an empty response." });
        return;
      }
      res.json({ text: translated, direction });
    } catch {
      res.status(502).json({
        error: "Unable to translate explanation right now. Please try again.",
      });
    }
  });

  // Multer & payload error handler
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err && typeof err === "object" && "code" in err) {
      const code = String((err as { code?: unknown }).code);
      if (code === "LIMIT_FILE_SIZE") {
        res.status(413).json({
          error: "Voice recording is too large (max 8 MB). Please record a shorter note.",
        });
        return;
      }
    }
    next(err);
  });

  if (!IS_PROD) {
    const { createServer } = await import("vite");
    const vite = await createServer({
      root: ROOT_DIR,
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(DIST_DIR)) {
    app.use(express.static(DIST_DIR));
    app.use((_req, res) => {
      res.sendFile(path.join(DIST_DIR, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`ECG Portal server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
