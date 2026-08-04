import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { WebSocketServer } from "ws";
import { GoogleGenAI, LiveServerMessage, Modality, Type } from "@google/genai";
import { getSystemInstruction } from "./src/services/personalityService.js";
import { createServer } from "http";

async function startServer() {
  const app = express();
  const PORT = 3000;
  const server = createServer(app);
  const wss = new WebSocketServer({ server, path: "/live" });

  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
  });

  wss.on("connection", (clientWs) => {
    let session: any = null;

    clientWs.on("message", async (data) => {
      try {
        const msg = JSON.parse(data.toString());

        if (msg.type === "init") {
          const systemInstruction = getSystemInstruction(msg.mode || "Sassy");
          
          session = await ai.live.connect({
            model: "gemini-3.1-flash-live-preview",
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: { prebuiltVoiceConfig: { voiceName: "Kore" } },
              },
              systemInstruction,
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              tools: [{
                functionDeclarations: [
                  {
                    name: "executeBrowserAction",
                    description: "Open a website or perform a browser action (like opening YouTube, Spotify, or WhatsApp). Call this when the user asks to open a site, play a song, or send a message.",
                    parameters: {
                      type: Type.OBJECT,
                      properties: {
                        actionType: { type: Type.STRING, description: "Type of action: 'open', 'youtube', 'spotify', 'whatsapp'" },
                        query: { type: Type.STRING, description: "The search query, website name, or message content." },
                        target: { type: Type.STRING, description: "The target phone number for WhatsApp, if applicable." }
                      },
                      required: ["actionType", "query"]
                    }
                  }
                ]
              }]
            },
            callbacks: {
              onopen: () => {
                clientWs.send(JSON.stringify({ type: "open" }));
              },
              onmessage: (message: LiveServerMessage) => {
                const audio = message.serverContent?.modelTurn?.parts?.[0]?.inlineData?.data;
                const interrupted = message.serverContent?.interrupted;
                const userText = message.serverContent?.modelTurn?.parts?.[0]?.text;
                const functionCalls = message.toolCall?.functionCalls;

                clientWs.send(JSON.stringify({
                  audio,
                  interrupted,
                  userText,
                  functionCalls
                }));
              },
              onclose: () => {
                clientWs.send(JSON.stringify({ type: "close" }));
              },
              onerror: (err: any) => {
                clientWs.send(JSON.stringify({ type: "error", error: err.toString() }));
              }
            }
          });
        } else if (msg.type === "toolResponse") {
          if (session) {
            session.sendToolResponse({ functionResponses: msg.functionResponses });
          }
        } else if (msg.audio) {
          if (session) {
            session.sendRealtimeInput({
              audio: { data: msg.audio, mimeType: "audio/pcm;rate=16000" }
            });
          }
        } else if (msg.text) {
          if (session) {
            session.sendRealtimeInput({ text: msg.text });
          }
        }
      } catch (err) {
        console.error("WS message error:", err);
      }
    });

    clientWs.on("close", () => {
      if (session) {
        session.close();
      }
    });
  });

  app.use(express.json());

  app.get("/api/config", (req, res) => {
    res.json({ apiKey: process.env.GEMINI_API_KEY });
  });

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
