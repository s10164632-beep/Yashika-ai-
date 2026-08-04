import React from 'react';
import { motion } from 'motion/react';

interface AICoreProps {
  isActive: boolean;
  isProcessing: boolean;
  isSpeaking: boolean;
}

export default function AICore({ isActive, isProcessing, isSpeaking }: AICoreProps) {
  return (
    <div className="relative flex items-center justify-center w-72 h-72">
      {/* Outer Orbitals */}
      <motion.div
        animate={{ rotate: 360 }}
        transition={{ duration: 20, repeat: Infinity, ease: "linear" }}
        className="absolute w-[120%] h-[120%] rounded-full border border-blue-500/20 border-t-blue-500/60"
        style={{ boxShadow: isActive ? "0 0 30px rgba(59, 130, 246, 0.15)" : "none" }}
      />
      <motion.div
        animate={{ rotate: -360 }}
        transition={{ duration: 15, repeat: Infinity, ease: "linear" }}
        className="absolute w-[105%] h-[105%] rounded-full border border-blue-400/10 border-b-blue-400/50"
      />
      <motion.div
        animate={{ rotate: 360 }}
        transition={{ duration: 10, repeat: Infinity, ease: "linear" }}
        className="absolute w-[90%] h-[90%] rounded-full border border-cyan-400/10 border-r-cyan-400/70"
      />

      {/* Inner Core Glowing Outline */}
      <motion.div
        animate={{
          scale: isSpeaking ? [1, 1.15, 1] : isActive ? [1, 1.05, 1] : 1,
          boxShadow: isSpeaking 
            ? ["0 0 40px rgba(6, 182, 212, 0.6)", "0 0 80px rgba(6, 182, 212, 0.3)", "0 0 40px rgba(6, 182, 212, 0.6)"]
            : isActive
              ? ["0 0 20px rgba(59, 130, 246, 0.4)", "0 0 40px rgba(59, 130, 246, 0.2)", "0 0 20px rgba(59, 130, 246, 0.4)"]
              : "0 0 0px rgba(0,0,0,0)",
        }}
        transition={{ duration: isSpeaking ? 0.6 : 2.5, repeat: Infinity, ease: "easeInOut" }}
        className={`w-40 h-40 rounded-full flex items-center justify-center bg-gradient-to-br transition-colors duration-500 ${
          isSpeaking 
            ? "from-cyan-400/30 to-blue-600/30" 
            : isActive 
              ? "from-blue-600/20 to-indigo-800/20" 
              : "from-gray-800/20 to-gray-900/20"
        }`}
      >
        {/* Core Center */}
        <div className="w-32 h-32 rounded-full bg-black/80 backdrop-blur-md flex items-center justify-center shadow-[inset_0_0_20px_rgba(0,0,0,0.8)] border border-white/5">
            {/* Pulsing inner dot */}
            <motion.div 
               animate={{ 
                 scale: isProcessing ? [1, 1.5, 1] : isSpeaking ? [1, 1.8, 1] : isActive ? [1, 1.2, 1] : 1, 
                 opacity: isProcessing ? [0.4, 1, 0.4] : 0.8 
               }}
               transition={{ 
                 duration: isProcessing ? 1 : isSpeaking ? 0.5 : 2, 
                 repeat: Infinity,
                 ease: "easeInOut"
               }}
               className={`w-12 h-12 rounded-full blur-sm transition-colors duration-500 ${isSpeaking ? 'bg-cyan-300' : isActive ? 'bg-blue-400' : 'bg-gray-700'}`}
               style={{ boxShadow: isActive ? (isSpeaking ? "0 0 30px rgba(103, 232, 249, 1)" : "0 0 20px rgba(96, 165, 250, 0.8)") : "none" }}
            />
            {/* Absolute center dot */}
            <div className={`absolute w-4 h-4 rounded-full transition-colors duration-500 ${isActive ? 'bg-white' : 'bg-gray-500'}`} style={{ boxShadow: isActive ? "0 0 10px white" : "none" }} />
        </div>
      </motion.div>
    </div>
  );
}
