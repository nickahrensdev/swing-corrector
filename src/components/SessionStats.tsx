import { StyleSheet, Text, View } from 'react-native';

import { dismissSession, useSession } from '@/state/session';
import { C } from '@/theme';
import { Button, Card, H2 } from './ui';

export function formatTime(sec: number) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/** The newest analyzed swing, shown over the camera while the session keeps recording. */
export function LastSwing() {
  const s = useSession();
  const l = s?.lastSwing;
  if (!s) return null;
  const pending = s.swingsFound - s.swingsAnalyzed - s.swingsFailed;
  return (
    <View style={styles.last}>
      {l ? (
        <>
          <Text style={styles.lastTitle}>Last swing · {l.title.split(' · ').pop()}</Text>
          <View style={styles.row}>
            <Mini label="Tempo" value={l.tempo ? `${l.tempo.toFixed(1)}:1` : '–'} />
            {l.noBall ? (
              <>
                <Mini label="Ball" value="None" />
                <Mini label="Projected yd" value={l.carryYd ? `~${Math.round(l.carryYd)}` : '–'} />
              </>
            ) : (
              <>
                <Mini label="Club mph*" value={l.clubSpeedMph ? `${Math.round(l.clubSpeedMph)}` : '–'} />
                <Mini label="Carry yd*" value={l.carryYd ? `${Math.round(l.carryYd)}` : '–'} />
              </>
            )}
          </View>
          <Text style={styles.lastTip}>{l.tip ?? 'Nothing big stands out'}</Text>
        </>
      ) : (
        <Text style={styles.lastTip}>Your first swing shows up here about half a minute after you hit it.</Text>
      )}
      {pending > 0 && <Text style={styles.lastTip}>Analyzing {pending} more…</Text>}
    </View>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <View>
      <Text style={styles.miniValue}>{value}</Text>
      <Text style={styles.miniLabel}>{label}</Text>
    </View>
  );
}

/** Live progress of the current practice session. */
export function SessionStats({ compact }: { compact?: boolean }) {
  const s = useSession();
  if (!s) return null;
  const pending = s.swingsFound - s.swingsAnalyzed - s.swingsFailed;
  const busy = s.piecesDone < s.piecesRecorded || pending > 0;
  if (compact) {
    return (
      <Text style={styles.compact}>
        {s.swingsFound} swing{s.swingsFound === 1 ? '' : 's'} found · {s.swingsAnalyzed} analyzed
      </Text>
    );
  }
  const done = !s.recording && !busy;
  return (
    <Card>
      <H2>{s.recording ? 'Session recording' : done ? 'Session analyzed' : 'Analyzing your session'}</H2>
      <View style={styles.row}>
        <Stat label="Swings found" value={s.swingsFound} />
        <Stat label="Analyzed" value={s.swingsAnalyzed} />
        {s.swingsFailed > 0 && <Stat label="Could not analyze" value={s.swingsFailed} />}
      </View>
      {!done && <Text style={styles.status}>{busy ? s.status : 'Waiting for the next piece of video'}</Text>}
      {s.error && <Text style={{ color: C.warn }}>{s.error}</Text>}
      {!s.recording && !done && (
        <Text style={styles.status}>Keep the app open until this finishes. Analyzed swings show up below as they are done.</Text>
      )}
      {done && <Button label="Hide" kind="secondary" onPress={dismissSession} />}
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <View style={{ alignItems: 'flex-start', minWidth: 90 }}>
      <Text style={styles.value}>{value}</Text>
      <Text style={styles.label}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  compact: { color: '#fff', fontWeight: '700' },
  row: { flexDirection: 'row', gap: 16, flexWrap: 'wrap' },
  value: { color: C.text, fontSize: 26, fontWeight: '800' },
  label: { color: C.sub, fontSize: 12 },
  status: { color: C.sub, fontSize: 13 },
  last: { backgroundColor: '#000b', padding: 12, borderRadius: 12, gap: 6, maxWidth: 320 },
  lastTitle: { color: C.accent, fontWeight: '800' },
  lastTip: { color: '#fffd', fontSize: 13 },
  miniValue: { color: '#fff', fontSize: 22, fontWeight: '800' },
  miniLabel: { color: '#fffa', fontSize: 11 },
});
