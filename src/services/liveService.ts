import { GoogleGenAI, LiveServerMessage, Modality, Type } from "@google/genai";
import { processCommand } from "./commandService";
import { PersonalityMode, getSystemInstruction } from "./personalityService";
import { playSuccessSound } from "../utils/audioUtils";

export class LiveSessionManager {
  private ai: GoogleGenAI | null = null;
  private ws: WebSocket | null = null;
  private audioContext: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private processor: ScriptProcessorNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private mode: PersonalityMode = "Sassy";
  
  private idleTimer: number | null = null;
  private readonly IDLE_TIMEOUT_MS = 60000;

  // Audio playback state
  private playbackContext: AudioContext | null = null;
  private nextPlayTime: number = 0;
  private isPlaying: boolean = false;
  public isMuted: boolean = false;
  
  public onStateChange: (state: "idle" | "listening" | "processing" | "speaking") => void = () => {};
  public onMessage: (sender: "user" | "yashika", text: string) => void = () => {};
  public onCommand: (url: string) => void = () => {};
  public onError: (message: string) => void = () => {};

  private updateState(state: "idle" | "listening" | "processing" | "speaking") {
    if (this.idleTimer) {
      window.clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    
    if (state === "listening") {
      this.idleTimer = window.setTimeout(() => {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ text: "SYSTEM_EVENT: The user has been completely silent for 60 seconds. Break the silence by proactively teasing them or saying something sassy to check on them (e.g., 'अरे क्या हुआ, बोलते-बोलते अचानक से सुई अटक गई क्या?'). Keep it natural." }));
        }
      }, this.IDLE_TIMEOUT_MS);
    }
    
    this.onStateChange(state);
  }

  constructor(mode: PersonalityMode = "Sassy") {
    this.mode = mode;
  }

  async start() {
    try {
      this.updateState("processing");
      
      const { getApiKey } = await import("./configService");
      const apiKey = await getApiKey();
      
      if (!apiKey) {
        throw new Error("Missing Gemini API Key");
      }
      
      this.ai = new GoogleGenAI({ apiKey });
      
      // Initialize Audio Contexts
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      this.audioContext = new AudioContextClass({ sampleRate: 16000 });
      this.playbackContext = new AudioContextClass({ sampleRate: 24000 });
      if (this.playbackContext.state === 'suspended') {
        this.playbackContext.resume();
      }
      this.nextPlayTime = this.playbackContext.currentTime;

      // Get Microphone
      this.mediaStream = await navigator.mediaDevices.getUserMedia({ 
        audio: {
          channelCount: 1,
          sampleRate: 16000,
          echoCancellation: true,
          noiseSuppression: true,
        } 
      });

      this.source = this.audioContext.createMediaStreamSource(this.mediaStream);
      this.processor = this.audioContext.createScriptProcessor(4096, 1, 1);

      this.processor.onaudioprocess = (e) => {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        const inputData = e.inputBuffer.getChannelData(0);
        const pcm16 = new Int16Array(inputData.length);
        for (let i = 0; i < inputData.length; i++) {
          let s = Math.max(-1, Math.min(1, inputData[i]));
          pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
        }
        
        // Convert to base64
        const buffer = new ArrayBuffer(pcm16.length * 2);
        const view = new DataView(buffer);
        for (let i = 0; i < pcm16.length; i++) {
          view.setInt16(i * 2, pcm16[i], true);
        }
        
        let binary = '';
        const bytes = new Uint8Array(buffer);
        for (let i = 0; i < bytes.byteLength; i++) {
          binary += String.fromCharCode(bytes[i]);
        }
        const base64Data = btoa(binary);

        try {
          this.ws?.send(JSON.stringify({ audio: base64Data }));
        } catch (err) {
          console.error("Error sending audio", err);
        }
      };

      this.source.connect(this.processor);
      this.processor.connect(this.audioContext.destination);

      // Connect to the backend WebSocket proxy
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      this.ws = new WebSocket(`${protocol}//${window.location.host}/live`);
      
      this.ws.onopen = () => {
        this.ws?.send(JSON.stringify({ type: 'init', mode: this.mode }));
      };

      this.ws.onmessage = (event) => {
        const message = JSON.parse(event.data);

        if (message.type === "open") {
          console.log("Live API Connected");
          this.updateState("listening");
        } else if (message.type === "close") {
          console.log("Live API Closed");
          this.stop();
        } else if (message.type === "error") {
          console.error("Live API Error:", message.error);
          this.onError("Connection lost. Please try again.");
          this.stop();
        } else {
          // Handle Audio Output
          if (message.audio) {
            this.updateState("speaking");
            this.playAudioChunk(message.audio);
          }

          // Handle Interruption
          if (message.interrupted) {
            this.stopPlayback();
            this.updateState("listening");
          }

          // Handle Transcriptions
          if (message.userText) {
             this.onMessage("yashika", message.userText);
          }

          // Handle Function Calls
          if (message.functionCalls && message.functionCalls.length > 0) {
            playSuccessSound();
            for (const call of message.functionCalls) {
              if (call.name === "executeBrowserAction") {
                const args = call.args as any;
                let url = "";
                if (args.actionType === "youtube") {
                  url = `https://www.youtube.com/results?search_query=${encodeURIComponent(args.query)}`;
                } else if (args.actionType === "spotify") {
                  url = `https://open.spotify.com/search/${encodeURIComponent(args.query)}`;
                } else if (args.actionType === "whatsapp") {
                  url = `https://web.whatsapp.com/send?phone=${args.target || ''}&text=${encodeURIComponent(args.query)}`;
                } else {
                  let websiteName = args.query.trim();
                  let websiteUrl = websiteName.replace(/\s+/g, "");
                  if (websiteUrl.startsWith("http://") || websiteUrl.startsWith("https://") || websiteUrl.startsWith("about:")) {
                    url = websiteUrl;
                  } else {
                    if (!websiteUrl.includes(".")) {
                      websiteUrl += ".com";
                    }
                    url = `https://www.${websiteUrl}`;
                  }
                }
                
                this.onCommand(url);
                
                // Send tool response
                if (this.ws && this.ws.readyState === WebSocket.OPEN) {
                  this.ws.send(JSON.stringify({
                    type: "toolResponse",
                    functionResponses: [{
                      name: call.name,
                      id: call.id,
                      response: { result: "Action executed successfully in the browser." }
                    }]
                  }));
                }
              }
            }
          }
        }
      };

      this.ws.onerror = (err) => {
        console.error("WS error:", err);
        this.onError("Connection error.");
        this.stop();
      };
      
      this.ws.onclose = () => {
        this.stop();
      };

    } catch (error: any) {
      if (error?.message === "Permission denied" || error?.name === "NotAllowedError") {
        console.warn("Microphone permission denied by user.");
      } else {
        console.error("Failed to start Live Session:", error);
      }
      this.stop();
      throw error;
    }
  }

  private playAudioChunk(base64Data: string) {
    if (!this.playbackContext || this.isMuted) return;
    
    try {
      if (this.playbackContext.state === 'suspended') {
        this.playbackContext.resume();
      }
      const binaryString = atob(base64Data);
      const len = binaryString.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }
      const buffer = new Int16Array(bytes.buffer);
      const audioBuffer = this.playbackContext.createBuffer(1, buffer.length, 24000);
      const channelData = audioBuffer.getChannelData(0);
      for (let i = 0; i < buffer.length; i++) {
        channelData[i] = buffer[i] / 32768.0;
      }
      
      const source = this.playbackContext.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(this.playbackContext.destination);
      
      const currentTime = this.playbackContext.currentTime;
      if (this.nextPlayTime < currentTime) {
        this.nextPlayTime = currentTime;
      }
      
      source.start(this.nextPlayTime);
      this.nextPlayTime += audioBuffer.duration;
      this.isPlaying = true;
      
      source.onended = () => {
        if (this.playbackContext && this.playbackContext.currentTime >= this.nextPlayTime - 0.1) {
          this.isPlaying = false;
          this.updateState("listening");
        }
      };
    } catch (e) {
      console.error("Error playing chunk", e);
    }
  }

  private stopPlayback() {
    if (this.playbackContext) {
      this.playbackContext.close();
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      this.playbackContext = new AudioContextClass({ sampleRate: 24000 });
      this.nextPlayTime = this.playbackContext.currentTime;
      this.isPlaying = false;
    }
  }

  stop() {
    if (this.processor) {
      this.processor.disconnect();
      this.processor = null;
    }
    if (this.source) {
      this.source.disconnect();
      this.source = null;
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach(t => t.stop());
      this.mediaStream = null;
    }
    if (this.audioContext) {
      this.audioContext.close();
      this.audioContext = null;
    }
    this.stopPlayback();
    
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    
    this.updateState("idle");
  }

  sendText(text: string) {
    if (this.idleTimer) {
      window.clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    this.updateState("listening"); // Restart the idle timer
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ text }));
    }
  }
}
