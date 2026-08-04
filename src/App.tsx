import React, { useState, useEffect, useRef, useCallback } from "react";
import { Mic, MicOff, Loader2, Volume2, VolumeX, Keyboard, Send, Trash2, X, Settings2, Info } from "lucide-react";
import { getYashikaResponse, getYashikaAudio, resetYashikaSession } from "./services/geminiService";
import { processCommand } from "./services/commandService";
import { LiveSessionManager } from "./services/liveService";
import AICore from "./components/AICore";
import PermissionModal from "./components/PermissionModal";
import { playPCM, playProcessingSound, playSuccessSound } from "./utils/audioUtils";
import { motion, AnimatePresence } from "motion/react";
import { PersonalityMode } from "./services/personalityService";

type AppState = "idle" | "listening" | "processing" | "speaking";

interface ChatMessage {
  id: string;
  sender: "user" | "yashika";
  text: string;
}

declare global {
  interface Window {
    SpeechRecognition: any;
    webkitSpeechRecognition: any;
  }
}

export default function App() {
  const [appState, setAppState] = useState<AppState>("idle");
  const [expression, setExpression] = useState<string>("smile");
  const [viewMode, setViewMode] = useState<"preview" | "chat">("preview");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(() => localStorage.getItem("yashika_avatar"));

  useEffect(() => {
    if (avatarUrl) localStorage.setItem("yashika_avatar", avatarUrl);
    else localStorage.removeItem("yashika_avatar");
  }, [avatarUrl]);

  const handleAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (e) => {
        setAvatarUrl(e.target?.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    const saved = localStorage.getItem("yashika_chat_history");
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {
        console.error("Failed to parse chat history", e);
      }
    }
    return [];
  });
  const messagesRef = useRef(messages);
  const [personalityMode, setPersonalityMode] = useState<PersonalityMode>(() => {
    return (localStorage.getItem("yashika_personality_mode") as PersonalityMode) || "Sassy";
  });
  const [showSettings, setShowSettings] = useState(false);
  const [showAbout, setShowAbout] = useState(false);

  useEffect(() => {
    messagesRef.current = messages;
    localStorage.setItem("yashika_chat_history", JSON.stringify(messages));
  }, [messages]);

  useEffect(() => {
    localStorage.setItem("yashika_personality_mode", personalityMode);
    resetYashikaSession();
  }, [personalityMode]);

  const [isMuted, setIsMuted] = useState(false);

  useEffect(() => {
    if (liveSessionRef.current) {
      liveSessionRef.current.isMuted = isMuted;
    }
  }, [isMuted]);

  const [showTextInput, setShowTextInput] = useState(false);
  const [textInput, setTextInput] = useState("");
  const [showPermissionModal, setShowPermissionModal] = useState(false);
  const [isSessionActive, setIsSessionActive] = useState(false);

  const liveSessionRef = useRef<LiveSessionManager | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages, appState]);

  useEffect(() => {
    if (appState === "processing") {
      playProcessingSound();
    }
  }, [appState]);

  const extractExpression = (text: string) => {
    const matches = text.match(/\[(.*?)\]/g);
    if (matches && matches.length > 0) {
      const lastTag = matches[matches.length - 1];
      return lastTag.replace('[', '').replace(']', '').trim();
    }
    return null;
  };

  const handleTextCommand = useCallback(async (finalTranscript: string) => {
    if (!finalTranscript.trim()) {
      setAppState("idle");
      return;
    }

    setMessages((prev) => [...prev, { id: Date.now().toString(), sender: "user", text: finalTranscript }]);
    
    // If live session is active, send text through it
    if (isSessionActive && liveSessionRef.current) {
      liveSessionRef.current.sendText(finalTranscript);
      return;
    }

    setAppState("processing");

    // 1. Check for browser commands
    const commandResult = processCommand(finalTranscript);

    let responseText = "";

    if (commandResult.isBrowserAction) {
      playSuccessSound();
      responseText = commandResult.action;
      setMessages((prev) => [...prev, { id: Date.now().toString() + "-s", sender: "yashika", text: responseText }]);
      
      if (!isMuted) {
        setAppState("speaking");
        const audioBase64 = await getYashikaAudio(responseText);
        if (audioBase64) {
          await playPCM(audioBase64);
        }
      }

      setAppState("idle");

      setTimeout(() => {
        if (commandResult.url) {
          window.open(commandResult.url, "_blank");
        }
      }, 1500);
    } else {
      // 2. General Chit-Chat via Gemini
      responseText = await getYashikaResponse(finalTranscript, messagesRef.current, personalityMode);
      
      const newExpr = extractExpression(responseText);
      if (newExpr) setExpression(newExpr);

      setMessages((prev) => [...prev, { id: Date.now().toString() + "-s", sender: "yashika", text: responseText }]);
      
      if (!isMuted) {
        setAppState("speaking");
        const audioBase64 = await getYashikaAudio(responseText);
        if (audioBase64) {
          await playPCM(audioBase64);
        }
      }
      setAppState("idle");
    }
  }, [isMuted, isSessionActive, personalityMode]);

  useEffect(() => {
    return () => {
      if (liveSessionRef.current) {
        liveSessionRef.current.stop();
      }
    };
  }, []);

  const toggleListening = async () => {
    if (isSessionActive) {
      setIsSessionActive(false);
      if (liveSessionRef.current) {
        liveSessionRef.current.stop();
        liveSessionRef.current = null;
      }
      setAppState("idle");
      resetYashikaSession();
    } else {
      try {
        setIsSessionActive(true);
        resetYashikaSession();
        
        const session = new LiveSessionManager(personalityMode);
        session.isMuted = isMuted;
        liveSessionRef.current = session;
        
        session.onStateChange = (state) => {
          setAppState(state);
          if (state === "idle") {
            setIsSessionActive(false);
          }
        };

        session.onError = (message) => {
          setMessages((prev) => [...prev, { id: Date.now().toString() + "-error", sender: "yashika", text: `[Error: ${message}]` }]);
        };

        session.onMessage = (sender, text) => {
          setMessages((prev) => [...prev, { id: Date.now().toString() + "-" + sender, sender, text }]);
          if (sender === "yashika") {
            const expr = extractExpression(text);
            if (expr) setExpression(expr);
          }
        };
        
        session.onCommand = (url) => {
          setTimeout(() => {
            window.open(url, "_blank");
          }, 1000);
        };

        await session.start();
      } catch (e: any) {
        if (e?.message === "Permission denied" || e?.name === "NotAllowedError") {
          console.warn("Microphone permission denied by user.");
          setShowPermissionModal(true);
        } else {
          console.error("Failed to start session", e);
          setMessages((prev) => [...prev, { id: Date.now().toString() + "-error", sender: "yashika", text: `[System: Failed to connect to server. ${e?.message || ''}]` }]);
        }
        setIsSessionActive(false);
        setAppState("idle");
      }
    }
  };

  const handleTextSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!textInput.trim()) return;
    
    handleTextCommand(textInput);
    setTextInput("");
    setShowTextInput(false);
  };

  return (
    <div className="h-[100dvh] w-screen bg-black text-white flex flex-col items-center justify-between font-sans relative overflow-hidden m-0 p-0">
      {/* 1st Watermark: Top Left Background */}
      <div className="absolute top-2 left-3 text-[10px] text-gray-800 font-mono tracking-widest pointer-events-none z-0 uppercase">
        Developed by Shivam Yadav
      </div>

      {showPermissionModal && (
        <PermissionModal 
          onClose={() => setShowPermissionModal(false)} 
        />
      )}

      <AnimatePresence>
        {showAbout && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          >
            <motion.div 
              initial={{ scale: 0.95, y: 10 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 10 }}
              className="bg-gray-900 border border-white/10 p-8 rounded-3xl shadow-2xl max-w-sm w-full relative"
            >
              <button 
                onClick={() => setShowAbout(false)}
                className="absolute top-4 right-4 p-2 text-white/50 hover:text-white transition-colors bg-white/5 rounded-full"
              >
                <X size={20} />
              </button>
              
              <div className="flex flex-col items-center text-center gap-4">
                <div className="w-20 h-20 rounded-full bg-gradient-to-tr from-cyan-500 to-blue-600 flex items-center justify-center shadow-[0_0_20px_rgba(6,182,212,0.5)]">
                  <span className="font-bold text-3xl font-mono text-white">Y</span>
                </div>
                <div>
                  <h2 className="text-2xl font-mono font-medium tracking-wide">Yashika <span className="text-cyan-400 font-bold">.AI</span></h2>
                  <p className="text-sm text-white/50 mt-1">Your Personal Execution Agent</p>
                </div>
                
                <div className="w-full h-px bg-white/10 my-2"></div>
                
                <p className="text-sm text-white/70 leading-relaxed">
                  Yashika is an advanced, ultra-responsive AI assistant designed to handle your daily tasks, provide intelligent assistance, and keep you productive.
                </p>

                {/* 2nd Watermark: Inside About Modal */}
                <div className="mt-4 pt-4 border-t border-white/10 w-full text-center">
                  <p className="text-[11px] text-gray-500 font-mono tracking-widest uppercase">
                    Developed by Shivam Yadav
                  </p>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* AMOLED Deep Background */}
      <div className="absolute inset-0 w-full h-full overflow-hidden pointer-events-none bg-black">
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[80%] h-[80%] bg-blue-900/10 blur-[150px] rounded-full" />
      </div>

      {/* Header */}
      <header className="absolute top-0 left-0 w-full flex justify-between items-start z-20 shrink-0 px-6 py-4 md:px-12 md:py-6">
        <div className="flex items-center gap-3 mt-1 group cursor-pointer relative">
          <label htmlFor="avatar-upload" className="cursor-pointer relative z-10 overflow-hidden w-10 h-10 rounded-full bg-gradient-to-tr from-cyan-500 to-blue-600 flex items-center justify-center shadow-[0_0_15px_rgba(6,182,212,0.5)] transition-transform group-hover:scale-105">
             {avatarUrl ? (
               <img src={avatarUrl} alt="Avatar" className="w-full h-full object-cover" />
             ) : (
               <span className="font-bold text-lg">Y</span>
             )}
             <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
               <span className="text-[10px] uppercase font-bold tracking-wider">Edit</span>
             </div>
          </label>
          <input 
            type="file" 
            id="avatar-upload" 
            accept="image/*" 
            className="hidden" 
            onChange={handleAvatarUpload} 
          />
          <div className="flex flex-col">
            <h1 className="text-xl font-mono font-medium tracking-wide opacity-90 leading-tight">Yashika <span className="text-cyan-400 font-bold">.AI</span></h1>
            <span className="text-[10px] text-cyan-400/50 tracking-widest uppercase font-medium">Core System Online</span>
          </div>
        </div>
        
        <div className="flex flex-col items-end gap-2">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowAbout(true)}
              className="p-2 rounded-full bg-white/5 hover:bg-white/10 transition-colors border border-white/10"
              title="About"
            >
              <Info size={18} className="opacity-70" />
            </button>

            <button
              onClick={() => setShowSettings(!showSettings)}
              className={`p-2 rounded-full transition-colors border border-white/10 ${showSettings ? 'bg-white/20 text-white' : 'bg-white/5 hover:bg-white/10'}`}
              title="Settings"
            >
              <Settings2 size={18} className="opacity-70" />
            </button>

            {messages.length > 0 && (
              <button
                onClick={() => {
                  if (confirm("Are you sure you want to clear the chat history?")) {
                    setMessages([]);
                    resetYashikaSession();
                  }
                }}
                className="p-2 rounded-full bg-white/5 hover:bg-red-500/20 hover:text-red-400 transition-colors border border-white/10"
                title="Clear Chat History"
              >
                <Trash2 size={18} className="opacity-70" />
              </button>
            )}
            <button
              onClick={() => setIsMuted(!isMuted)}
              className="p-2 rounded-full bg-white/5 hover:bg-white/10 transition-colors border border-white/10"
              title={isMuted ? "Unmute" : "Mute"}
            >
              {isMuted ? (
                <VolumeX size={18} className="opacity-70" />
              ) : (
                <Volume2 size={18} className="opacity-70" />
              )}
            </button>
          </div>

          <AnimatePresence>
            {showSettings && (
              <motion.div 
                initial={{ opacity: 0, y: -10, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -10, scale: 0.95 }}
                className="mt-2 bg-[#121212] border border-white/10 p-2 rounded-2xl shadow-2xl flex flex-col gap-1 w-48 backdrop-blur-xl"
              >
                <div className="px-3 py-1.5 text-xs text-white/40 uppercase tracking-wider font-semibold">Mode</div>
                {(["Sassy"] as PersonalityMode[]).map((mode) => (
                  <button
                    key={mode}
                    onClick={() => {
                      setPersonalityMode(mode);
                      setShowSettings(false);
                      // If active, tell the user they need to restart the session
                      if (isSessionActive) {
                        alert("Mode changed. Please end and restart the session to apply.");
                      }
                    }}
                    className={`text-left px-3 py-2 rounded-xl text-sm transition-colors ${
                      personalityMode === mode 
                        ? "bg-violet-600/30 text-violet-300 font-medium border border-violet-500/30" 
                        : "text-white/70 hover:bg-white/10 hover:text-white"
                    }`}
                  >
                    {mode}
                  </button>
                ))}
                {/* 3rd Watermark: Inside Settings Menu */}
                <div className="mt-2 pt-2 border-t border-white/5 text-center">
                  <span className="text-[9px] text-gray-600 font-mono tracking-widest uppercase">
                    Developed by Shivam Yadav
                  </span>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </header>

      {/* Main Content - Visualizer & Chat */}
      <main className="absolute inset-0 flex flex-col items-center justify-center w-full h-full z-10 overflow-hidden pt-24 pb-32 px-4 md:px-12 pointer-events-none">
        
        {viewMode === "preview" ? (
          /* Preview Mode: Centered AI Core */
          <div className="absolute inset-0 flex items-center justify-center pointer-events-auto z-0">
             <AICore isActive={isSessionActive} isProcessing={appState === "processing"} isSpeaking={appState === "speaking"} />
          </div>
        ) : (
          /* Chat Mode: Scrollable Messages */
          <div className="absolute inset-0 flex flex-col pt-24 pb-36 px-4 md:px-12 overflow-y-auto pointer-events-auto z-0 scrollbar-hide">
            <div className="flex flex-col gap-4 max-w-2xl w-full mx-auto pb-4">
              {messages.length === 0 ? (
                <div className="text-center text-white/30 italic mt-10">No messages yet. Start a session to talk.</div>
              ) : (
                messages.map((msg) => (
                  <div key={msg.id} className={`flex flex-col max-w-[85%] ${msg.sender === "user" ? "self-end items-end" : "self-start items-start"}`}>
                    <div className={`px-4 py-3 rounded-2xl ${
                      msg.sender === "user" 
                        ? "bg-blue-600 text-white rounded-br-sm" 
                        : "bg-gray-800 text-gray-200 rounded-bl-sm border border-white/5"
                    }`}>
                      {msg.text}
                    </div>
                  </div>
                ))
              )}
              {/* 4th Watermark: Bottom of chat */}
              <div className="text-center py-4 text-[10px] text-gray-800 font-mono tracking-widest uppercase select-none pointer-events-none">
                Developed by Shivam Yadav
              </div>
              <div ref={messagesEndRef} />
            </div>
          </div>
        )}

        {/* Status Overlays (Only show in Preview) */}
        {viewMode === "preview" && (
          <div className="absolute top-1/4 left-8 md:left-24 flex flex-col justify-center gap-4 z-10">
            <div className="h-6">
              <AnimatePresence>
                {appState === "processing" && (
                  <motion.div
                    initial={{ opacity: 0, x: -20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -20 }}
                    className="flex items-center gap-2 text-cyan-400 text-sm md:text-base italic font-mono"
                  >
                    <Loader2 size={16} className="animate-spin" />
                    Processing...
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        )}

        {viewMode === "preview" && (
          <div className="absolute top-1/4 right-8 md:right-24 flex flex-col justify-center gap-4 z-10">
            <div className="h-6 flex justify-end">
              <AnimatePresence>
                {appState === "listening" && (
                  <motion.div
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 20 }}
                    className="flex items-center gap-2 text-blue-400 text-sm md:text-base italic font-mono"
                  >
                    <div className="w-2 h-2 rounded-full bg-blue-500 animate-pulse shadow-[0_0_10px_blue]" />
                    Listening...
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        )}
      </main>

      {/* Controls */}
      <footer className="absolute bottom-0 left-0 w-full flex flex-col items-center justify-center pb-6 md:pb-8 z-20 shrink-0 gap-4 pointer-events-auto">
        
        {/* View Toggle */}
        <div className="flex items-center bg-gray-900/80 backdrop-blur-md rounded-full p-1 border border-white/10 shadow-lg">
          <button 
            onClick={() => setViewMode("preview")}
            className={`px-4 py-1.5 rounded-full text-sm font-medium transition-all ${viewMode === "preview" ? "bg-blue-600 text-white shadow-md" : "text-white/50 hover:text-white"}`}
          >
            Preview
          </button>
          <button 
            onClick={() => setViewMode("chat")}
            className={`px-4 py-1.5 rounded-full text-sm font-medium transition-all ${viewMode === "chat" ? "bg-blue-600 text-white shadow-md" : "text-white/50 hover:text-white"}`}
          >
            Chat
          </button>
        </div>

        <AnimatePresence>
          {showTextInput && (
            <motion.form 
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 20 }}
              onSubmit={handleTextSubmit}
              className="w-full max-w-md flex items-center gap-2 bg-gray-900 border border-blue-500/30 rounded-full p-1 pl-4 backdrop-blur-md shadow-[0_0_20px_rgba(59,130,246,0.15)]"
            >
              <input 
                type="text"
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                placeholder="Message Yashika..."
                className="flex-1 bg-transparent border-none outline-none text-white placeholder:text-white/30 text-sm font-sans"
                autoFocus
              />
              <button 
                type="submit"
                disabled={!textInput.trim()}
                className="p-2 rounded-full bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:hover:bg-blue-600 transition-colors"
              >
                <Send size={16} />
              </button>
            </motion.form>
          )}
        </AnimatePresence>

        <div className="flex items-center gap-4">
          <button
            onClick={toggleListening}
            className={`
              group relative flex items-center gap-3 px-8 py-4 rounded-full font-bold tracking-wide transition-all duration-300 shadow-2xl
              ${
                isSessionActive
                  ? "bg-red-500/20 text-red-400 border border-red-500/50 hover:bg-red-500/30 shadow-[0_0_20px_rgba(239,68,68,0.2)]"
                  : "bg-blue-600 text-white border border-blue-400/50 hover:bg-blue-500 hover:scale-105 shadow-[0_0_20px_rgba(59,130,246,0.3)]"
              }
            `}
          >
            {isSessionActive ? (
              <>
                <MicOff size={20} />
                <span>End Session</span>
              </>
            ) : (
              <>
                <Mic size={20} className="group-hover:animate-bounce" />
                <span>Start Session</span>
              </>
            )}
          </button>
          
          {!isSessionActive && (
            <button
              onClick={() => setShowTextInput(!showTextInput)}
              className="p-4 rounded-full bg-gray-800 border border-white/10 hover:bg-gray-700 transition-colors shadow-xl text-cyan-400"
              title="Keyboard"
            >
              <Keyboard size={20} />
            </button>
          )}
        </div>
      </footer>

      {/* 5th Watermark: Bottom Right Overall */}
      <div className="absolute bottom-2 right-3 text-[10px] text-gray-800 font-mono tracking-widest pointer-events-none z-50 uppercase">
        Developed by Shivam Yadav
      </div>
    </div>
  );
}

