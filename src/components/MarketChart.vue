<script setup lang="ts">
import { computed } from 'vue';
import { formatKoboToNgn } from '@/lib/formatters';

export interface SnapshotPoint {
  median_price_kobo: number | null;
  vwap_price_kobo: number | null;
  calculated_at: string | null;
  trade_count: number;
}

const props = defineProps<{
  snapshots: SnapshotPoint[];
}>();

const points = computed(() => {
  const valid = props.snapshots
    .map((s) => ({
      price: s.median_price_kobo ?? s.vwap_price_kobo ?? 0,
      at: s.calculated_at,
      trades: s.trade_count,
    }))
    .filter((p) => p.price > 0);

  if (valid.length === 0) {
    return { path: '', dots: [] as Array<{ x: number; y: number; price: number; at: string | null }>, min: 0, max: 0 };
  }

  const width = 640;
  const height = 160;
  const pad = 16;
  const prices = valid.map((v) => v.price);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const span = Math.max(1, max - min);

  const dots = valid.map((v, idx) => {
    const x = valid.length === 1 ? width / 2 : pad + (idx / (valid.length - 1)) * (width - pad * 2);
    const y = height - pad - ((v.price - min) / span) * (height - pad * 2);
    return { x, y, price: v.price, at: v.at };
  });

  const path = dots.map((d, i) => `${i === 0 ? 'M' : 'L'} ${d.x.toFixed(1)} ${d.y.toFixed(1)}`).join(' ');

  return { path, dots, min, max };
});
</script>

<template>
  <div class="chart-box">
    <template v-if="points.dots.length > 0">
      <div class="row-between small muted" style="margin-bottom: 0.45rem;">
        <span>Low: <strong class="mono">{{ formatKoboToNgn(points.min) }}</strong></span>
        <span>High: <strong class="mono">{{ formatKoboToNgn(points.max) }}</strong></span>
      </div>
      <svg viewBox="0 0 640 160" class="chart-svg" role="img" aria-label="VERY to NGN price history">
        <defs>
          <linearGradient id="venanceLineGrad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stop-color="#10b981" />
            <stop offset="100%" stop-color="#22d3ee" />
          </linearGradient>
        </defs>
        <path
          v-if="points.dots.length > 1"
          :d="points.path"
          fill="none"
          stroke="url(#venanceLineGrad)"
          stroke-width="3"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
        <circle
          v-for="(dot, i) in points.dots"
          :key="i"
          :cx="dot.x"
          :cy="dot.y"
          r="4"
          fill="#34d399"
        >
          <title>{{ formatKoboToNgn(dot.price) }}</title>
        </circle>
      </svg>
    </template>
    <div v-else class="empty-chart small muted">
      Price chart populates automatically as verified P2P &amp; swap trades settle.
    </div>
  </div>
</template>

<style scoped>
.chart-svg {
  width: 100%;
  height: 150px;
  display: block;
}

.empty-chart {
  padding: 2rem 1rem;
  text-align: center;
  border: 1px dashed var(--border-subtle);
  border-radius: 14px;
}
</style>
