import { useEffect, useRef, useState } from 'react';

// Push-to-talk using the browser's speech recognition. No audio is stored by this app;
// note that Chrome/Android send audio to the platform's recognition service.
export function useSpeechInput(onText: (t: string) => void) {
  const Ctor: any = typeof window !== 'undefined' ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition : null;
  const rec = useRef<any>(null);
  const [listening, setListening] = useState(false);
  const [denied, setDenied] = useState(false);

  const start = () => {
    if (!Ctor || listening) return;
    const r = new Ctor();
    r.lang = navigator.language?.startsWith('en') ? navigator.language : 'en-GB';
    r.interimResults = true;
    r.continuous = false;
    r.onresult = (e: any) => onText(Array.from(e.results).map((x: any) => x[0].transcript).join(' '));
    r.onerror = (e: any) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed' || e.error === 'audio-capture') setDenied(true);
      setListening(false);
    };
    r.onend = () => setListening(false);
    rec.current = r;
    try {
      r.start();
      setListening(true);
    } catch {
      setDenied(true);
    }
  };
  const stop = () => {
    rec.current?.stop();
    setListening(false);
  };
  useEffect(() => () => rec.current?.abort?.(), []);
  return { supported: Boolean(Ctor), listening, denied, start, stop };
}

export function useSpeechOutput() {
  const [speaking, setSpeaking] = useState(false);
  const say = (text: string) => {
    if (!('speechSynthesis' in window)) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-GB';
    u.rate = 0.98;
    u.onend = () => setSpeaking(false);
    u.onerror = () => setSpeaking(false);
    setSpeaking(true);
    speechSynthesis.speak(u);
  };
  const stop = () => {
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    setSpeaking(false);
  };
  useEffect(() => () => { if ('speechSynthesis' in window) speechSynthesis.cancel(); }, []);
  return { speaking, say, stop };
}
