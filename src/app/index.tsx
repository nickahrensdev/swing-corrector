import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { SwingRecord } from '@/analysis/types';
import { Body, Button, Card, H1 } from '@/components/ui';
import { listSwings } from '@/storage/storage';
import { C, maxWidth, R } from '@/theme';

export default function Home() {
  const [swings, setSwings] = useState<SwingRecord[] | null>(null);
  const insets = useSafeAreaInsets();

  useFocusEffect(
    useCallback(() => {
      listSwings()
        .then(setSwings)
        .catch(() => setSwings([]));
    }, []),
  );

  return (
    <FlatList
      style={{ backgroundColor: C.bg }}
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
      data={swings ?? []}
      keyExtractor={(s) => s.id}
      ListHeaderComponent={
        <View style={{ gap: 16, marginBottom: 8 }}>
          <Card>
            <H1>Fix your swing, one swing at a time</H1>
            <Body muted>
              Set your phone up, hit a shot, and get a slow-motion replay with a skeleton overlay, a shot tracer and
              numbers for your body and the ball.
            </Body>
            <Button label="Analyze a new swing" onPress={() => router.push('/new')} />
          </Card>
          {swings && swings.length > 0 && <Text style={styles.section}>Your swings</Text>}
        </View>
      }
      ListEmptyComponent={
        swings ? (
          <Body muted>No swings yet. Your recordings stay on this device.</Body>
        ) : undefined
      }
      renderItem={({ item }) => <SwingRow swing={item} />}
      ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
    />
  );
}

function SwingRow({ swing }: { swing: SwingRecord }) {
  const date = new Date(swing.createdAt);
  const s = swing.summary;
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/swing/[id]', params: { id: swing.id } })}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={styles.rowTitle}>{swing.title}</Text>
        <Text style={styles.rowSub}>
          {date.toLocaleDateString()} {date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} ·{' '}
          {swing.setup.view === 'face-on' ? 'Face-on' : 'Down the line'}
        </Text>
      </View>
      {swing.status === 'analyzed' && s ? (
        <View style={styles.stats}>
          <Stat label="Tempo" value={s.tempo ? `${s.tempo.toFixed(1)}:1` : '–'} />
          <Stat label="Club" value={s.clubSpeedMph ? `${Math.round(s.clubSpeedMph)}` : '–'} />
          <Stat label="Carry" value={s.carryYd ? `${Math.round(s.carryYd)}` : '–'} />
        </View>
      ) : (
        <Text style={[styles.rowSub, swing.status === 'failed' && { color: C.bad }]}>
          {swing.status === 'failed' ? 'Failed' : 'Not analyzed'}
        </Text>
      )}
    </Pressable>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ alignItems: 'center', minWidth: 48 }}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 0, width: '100%', maxWidth, alignSelf: 'center' },
  section: { color: C.sub, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6, fontSize: 13 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: R.md,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
  },
  rowTitle: { color: C.text, fontSize: 16, fontWeight: '700' },
  rowSub: { color: C.sub, fontSize: 13 },
  stats: { flexDirection: 'row', gap: 8 },
  statValue: { color: C.text, fontWeight: '800', fontSize: 16 },
  statLabel: { color: C.muted, fontSize: 11 },
});
