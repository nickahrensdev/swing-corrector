import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { analyzeRecord, importVideo } from '@/analysis/pipeline';
import { Body, Button, Progress } from '@/components/ui';
import { useAnalyzer } from '@/components/AnalyzerHost';
import { takePending } from '@/state/pending';
import { C } from '@/theme';

export default function Process() {
  const client = useAnalyzer();
  const [text, setText] = useState('Getting ready');
  const [progress, setProgress] = useState<number | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const job = takePending();
    if (!job) {
      router.replace('/');
      return;
    }
    (async () => {
      const status = (t: string, p?: number) => {
        setText(t);
        setProgress(p);
      };
      const records = await importVideo(client, job.input, job.setup, status);
      const done: string[] = [];
      for (let i = 0; i < records.length; i++) {
        const prefix = records.length > 1 ? `Swing ${i + 1} of ${records.length}: ` : '';
        try {
          await analyzeRecord(client, records[i], (t, p) => status(prefix + t, p));
          done.push(records[i].id);
        } catch (e) {
          if (records.length === 1) throw e;
        }
      }
      if (done.length === 1) router.replace({ pathname: '/swing/[id]', params: { id: done[0] } });
      else if (done.length) router.replace('/');
      else throw new Error('None of the swings in this video could be analyzed.');
    })().catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [client]);

  return (
    <View style={styles.fill}>
      {error ? (
        <View style={{ gap: 16, maxWidth: 420 }}>
          <Body>{error}</Body>
          <Button label="Back to my swings" kind="secondary" onPress={() => router.replace('/')} />
        </View>
      ) : (
        <Progress text={text} value={progress} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: C.bg },
});
