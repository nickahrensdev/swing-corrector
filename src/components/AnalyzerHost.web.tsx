// Web: the analyzer page runs in a hidden iframe on the same origin.
import { createContext, useContext, type ReactNode } from 'react';

import { ANALYZER_HTML } from '@/analysis/analyzerHtml';
import { AnalyzerClient } from '@/analysis/client';

const AnalyzerContext = createContext<AnalyzerClient | null>(null);

// One analyzer page for the whole app.
const holder: { current: HTMLIFrameElement | null } = { current: null };

export function AnalyzerProvider({ children }: { children: ReactNode }) {
  return (
    <AnalyzerContext.Provider value={client}>
      {children}
      <iframe
        ref={(el) => {
          holder.current = el;
        }}
        title="analyzer"
        srcDoc={ANALYZER_HTML}
        style={{ position: 'fixed', width: 2, height: 2, left: -10, top: -10, opacity: 0, border: 0, pointerEvents: 'none' }}
      />
    </AnalyzerContext.Provider>
  );
}

function createClient(ref: { current: HTMLIFrameElement | null }) {
  return new AnalyzerClient({
    send(msg) {
      ref.current?.contentWindow?.postMessage({ ...msg, __swingIn: true }, '*');
    },
    async sendVideo(source) {
      let blob = source.blob;
      if (!blob) blob = await (await fetch(source.uri)).blob();
      ref.current?.contentWindow?.postMessage({ type: 'load', blob, __swingIn: true }, '*');
    },
  });
}

const client = createClient(holder);

// Listen from the start so the page's first "ready" message is never missed.
if (typeof window !== 'undefined') {
  window.addEventListener('message', (e: MessageEvent) => {
    if (e.source !== holder.current?.contentWindow) return;
    if (e.data && e.data.__swing) client.onMessage(e.data);
  });
}

export function useAnalyzer(): AnalyzerClient {
  const c = useContext(AnalyzerContext);
  if (!c) throw new Error('AnalyzerProvider is missing');
  return c;
}
