// iOS/Android: the analyzer page runs in a hidden WebView.
import { createContext, useContext, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView as RNWebView, type WebViewMessageEvent } from 'react-native-webview';

import { ANALYZER_HTML } from '@/analysis/analyzerHtml';
import { AnalyzerClient } from '@/analysis/client';
import { readVideoBase64, storageRootUri, writeAnalyzerPage } from '@/storage/storage';

// The library's default type parameter collapses props to `never` with current React types.
type Props = Record<string, unknown>;
const AnalyzerWebView = RNWebView<Props>;
type WebViewInstance = RNWebView<Props>;

// One analyzer page for the whole app.
const holder: { current: WebViewInstance | null } = { current: null };

const AnalyzerContext = createContext<AnalyzerClient | null>(null);

const CHUNK = 512 * 1024;

export function AnalyzerProvider({ children }: { children: ReactNode }) {
  return (
    <AnalyzerContext.Provider value={client}>
      {children}
      <View pointerEvents="none" style={styles.hidden}>
        <AnalyzerWebView
          // The page lives next to the videos so it is allowed to read them.
          source={{ uri: PAGE_URI }}
          allowingReadAccessToURL={storageRootUri()}
          allowFileAccess
          allowFileAccessFromFileURLs
          allowUniversalAccessFromFileURLs
          ref={(el) => {
            holder.current = el;
          }}
          originWhitelist={['*']}
          javaScriptEnabled
          mediaPlaybackRequiresUserAction={false}
          allowsInlineMediaPlayback
          onMessage={(e: WebViewMessageEvent) => {
            try {
              client.onMessage(JSON.parse(e.nativeEvent.data));
            } catch {
              // ignore malformed messages
            }
          }}
        />
      </View>
    </AnalyzerContext.Provider>
  );
}

function createClient(ref: { current: WebViewInstance | null }) {
  return new AnalyzerClient({
    send(msg) {
      ref.current?.injectJavaScript(`window.__swingHandle(${JSON.stringify(msg)});true;`);
    },
    // Read the file straight from disk; large session videos are too big to pass as text.
    async sendVideo(source) {
      ref.current?.injectJavaScript(`window.__swingHandle(${JSON.stringify({ type: 'load-url', url: source.uri })});true;`);
    },
    async sendBytes(source, key) {
      const b64 = await readVideoBase64(key);
      for (let i = 0; i < b64.length; i += CHUNK) {
        ref.current?.injectJavaScript(`window.__swingHandle({type:'chunk',data:'${b64.slice(i, i + CHUNK)}'});true;`);
        // Yield between chunks so large videos do not block the UI thread.
        await new Promise((r) => setTimeout(r, 0));
      }
      ref.current?.injectJavaScript(`window.__swingHandle({type:'load-chunks',mime:'${source.mime}'});true;`);
    },
  });
}

const client = createClient(holder);
const PAGE_URI = writeAnalyzerPage(ANALYZER_HTML);

export function useAnalyzer(): AnalyzerClient {
  const c = useContext(AnalyzerContext);
  if (!c) throw new Error('AnalyzerProvider is missing');
  return c;
}

const styles = StyleSheet.create({
  hidden: { position: 'absolute', width: 2, height: 2, opacity: 0, left: -10, top: -10 },
});
