import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { Metric } from '@/analysis/types';
import { C } from '@/theme';

function fmt(m: Metric) {
  if (m.value === null) return '–';
  const v = m.value;
  if (m.unit === ':1') return `${v.toFixed(1)}:1`;
  if (m.key === 'smash') return v.toFixed(2);
  if (m.unit === 's') return `${v.toFixed(2)} s`;
  if (m.unit === 'rpm') return `${Math.round(v / 100) * 100} rpm`;
  if (m.unit === '°') return `${Math.round(v)}°`;
  return `${Math.round(v)}${m.unit ? ` ${m.unit}` : ''}`;
}

function tone(m: Metric) {
  if (m.value === null || !m.target) return C.text;
  const [lo, hi] = m.target;
  if (m.value >= lo && m.value <= hi) return C.good;
  const span = hi - lo || 1;
  const off = m.value < lo ? (lo - m.value) / span : (m.value - hi) / span;
  return off > 0.5 ? C.bad : C.warn;
}

export function MetricGrid({ metrics }: { metrics: Metric[] }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <View style={styles.grid}>
      {metrics.map((m) => (
        <Pressable key={m.key} style={styles.cell} onPress={() => setOpen(open === m.key ? null : m.key)}>
          <Text style={styles.label} numberOfLines={1}>
            {m.label}
          </Text>
          <Text style={[styles.value, { color: tone(m) }]}>{fmt(m)}</Text>
          <Text
            style={[
              styles.badge,
              m.confidence === 'measured' ? styles.measured : m.confidence === 'projected' ? styles.projected : styles.estimated,
            ]}>
            {m.confidence === 'measured' ? 'Measured' : m.confidence === 'projected' ? 'Projected' : 'Estimated'}
          </Text>
          {m.target && (
            <Text style={styles.target}>
              Typical {m.unit === ':1' ? `${m.target[0]}–${m.target[1]}:1` : `${m.target[0]}–${m.target[1]}${m.unit === '°' ? '°' : ` ${m.unit}`}`}
            </Text>
          )}
          {open === m.key && <Text style={styles.help}>{m.help}</Text>}
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  cell: {
    flexGrow: 1,
    flexBasis: 150,
    backgroundColor: C.cardAlt,
    borderRadius: 12,
    padding: 12,
    gap: 3,
    borderWidth: 1,
    borderColor: C.border,
  },
  label: { color: C.sub, fontSize: 12, fontWeight: '700' },
  value: { fontSize: 22, fontWeight: '800', fontVariant: ['tabular-nums'] },
  badge: { alignSelf: 'flex-start', fontSize: 10, fontWeight: '800', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, overflow: 'hidden' },
  measured: { color: '#05210F', backgroundColor: C.accent },
  estimated: { color: '#2A1A00', backgroundColor: C.warn },
  projected: { color: '#0A1A2E', backgroundColor: C.trail },
  target: { color: C.muted, fontSize: 11 },
  help: { color: C.sub, fontSize: 12, lineHeight: 17, marginTop: 4 },
});
