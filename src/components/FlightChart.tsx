import { useState } from 'react';
import { Text, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Line, Polyline, Text as SvgText } from 'react-native-svg';

import type { FlightModel } from '@/analysis/types';
import { C } from '@/theme';

/** Side view (height vs distance) and top view (offline vs distance) of the modeled flight. */
export function FlightChart({ flight, projected }: { flight: FlightModel; projected?: boolean }) {
  const [w, setW] = useState(0);
  const maxX = Math.max(50, Math.ceil(flight.totalYd / 50) * 50);
  const maxY = Math.max(20, Math.ceil(flight.apexYd / 10) * 10);
  const h = 150;
  const pad = 28;
  const sx = (x: number) => pad + (x / maxX) * (w - pad - 8);
  const sy = (y: number) => h - 18 - (y / maxY) * (h - 30);
  const grid = Array.from({ length: maxX / 50 + 1 }, (_, i) => i * 50);
  return (
    <View onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)} style={{ gap: 6 }}>
      {w > 0 && (
        <Svg width={w} height={h}>
          {grid.map((g) => (
            <Line key={g} x1={sx(g)} x2={sx(g)} y1={8} y2={h - 18} stroke={C.border} strokeWidth={1} />
          ))}
          <Line x1={pad} x2={w - 8} y1={sy(0)} y2={sy(0)} stroke={C.accentDim} strokeWidth={2} />
          {grid.map((g) => (
            <SvgText key={`t${g}`} x={sx(g)} y={h - 4} fill={C.muted} fontSize={10} textAnchor="middle">
              {g}
            </SvgText>
          ))}
          <SvgText x={4} y={sy(maxY) + 4} fill={C.muted} fontSize={10}>
            {maxY}
          </SvgText>
          <Polyline
            points={flight.side.map((p) => `${sx(p.x)},${sy(p.y)}`).join(' ')}
            stroke={C.tracer}
            strokeWidth={3}
            strokeDasharray={projected ? '8 6' : undefined}
            fill="none"
          />
          <Line
            x1={sx(flight.carryYd)}
            x2={sx(flight.totalYd)}
            y1={sy(0)}
            y2={sy(0)}
            stroke={C.tracer}
            strokeWidth={3}
            strokeDasharray="4 4"
          />
        </Svg>
      )}
      <Text style={{ color: C.muted, fontSize: 12 }}>
        {projected
          ? 'Side view in yards. Projected from your swing alone; no ball was hit.'
          : 'Side view in yards. The dashed part is roll. This flight is modeled, not tracked.'}
      </Text>
    </View>
  );
}
