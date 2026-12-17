<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { RouterLink } from 'vue-router';
import { RefreshCw, Repeat, ArrowLeftRight, ShoppingBag, Landmark, ShieldAlert } from '@lucide/vue';
import { apiRequest } from '@/lib/api';
import { formatIsoDate, formatKoboToNgn, formatWeiSummary, formatWeiToVery, truncateAddress } from '@/lib/formatters';
import { useAuthStore } from '@/stores/auth';
import MarketChart, { type SnapshotPoint } from '@/components/MarketChart.vue';

interface GlobalPriceReference {
  very_usd_micros: number;
  usd_ngn_kobo: number;
  reference_kobo_per_very: number;
  band_mode: 'collar' | 'fixed_peg' | 'off';
  collar_bps: number;
  min_allowed_kobo: number | null;
  max_allowed_kobo: number | null;
  very_source: 'veryscan_live' | 'admin_usd_peg';
  fx_source: 'admin_manual_fx' | 'open_er_api' | 'cached_fx';
}

interface MarketIndicators {
  latest_price_kobo: number | null;
  median_price_kobo: number | null;
  vwap_price_kobo: number | null;
  best_buy_kobo: number | null;
  best_sell_kobo: number | null;
  spread_kobo: number | null;
  trade_count: number;
  total_volume_wei: string;
  confidence_level: string;
  warning: string | null;
  calculated_at: string | null;
  global_reference?: GlobalPriceReference;
}

interface LinkedWallet {
  id: number;
  address: string;
  label?: string | null;
  balance_wei: string;
  balance_very: string;
  block_number: number | null;
  is_stale: boolean;
  status_note: string | null;
  cooling_off_until: string | null;
  last_synced_at: string | null;
}

const auth = useAuthStore();
const windowLabel = ref<'24h' | '7d'>('24h');
const indicators = ref<MarketIndicators | null>(null);
const snapshots = ref<SnapshotPoint[]>([]);
const wallets = ref<LinkedWallet[]>([]);
const marketLoading = ref(true);
const walletsLoading = ref(Boolean(auth.isAuthenticated));
const syncing = ref(false);
const errorMsg = ref('');
let marketTimer: number | null = null;

async function loadMarket(showLoader = false): Promise<void> {
  if (showLoader) marketLoading.value = true;
  try {
    const [ind, hist] = await Promise.all([
      apiRequest<MarketIndicators>(`/market/indicators?window=${windowLabel.value}`, { auth: false }),
      apiRequest<{ snapshots: SnapshotPoint[] }>(`/market/history?window=${windowLabel.value}&limit=24`, { auth: false }),
    ]);
    indicators.value = ind;
    snapshots.value = hist.snapshots ?? [];
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : 'Unable to fetch market indicators.';
  } finally {
    marketLoading.value = false;
  }
}

async function loadWallets(showLoader = false): Promise<void> {
  if (!auth.isAuthenticated) {
    walletsLoading.value = false;
    return;
  }
  if (showLoader) walletsLoading.value = true;
  try {
    const res = await apiRequest<{ wallets: LinkedWallet[] }>('/wallets');
    wallets.value = res.wallets ?? [];
  } catch {
    // Non-fatal on overview
  } finally {
    walletsLoading.value = false;
  }
}

async function refreshPrimaryWallet(): Promise<void> {
  const active = wallets.value[0];
  if (!active) return;
  syncing.value = true;
  try {
    await apiRequest(`/wallets/${active.id}/refresh`, { method: 'POST' });
    await loadWallets();
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : 'Unable to refresh wallet balance.';
  } finally {
    syncing.value = false;
  }
}

async function switchWindow(next: '24h' | '7d'): Promise<void> {
  windowLabel.value = next;
  await loadMarket(true);
}

onMounted(async () => {
  await Promise.all([
    loadMarket(true),
    loadWallets(true),
    auth.isAuthenticated ? auth.fetchMe() : Promise.resolve(),
  ]);
  marketTimer = window.setInterval(() => {
    void loadMarket(false);
  }, 30000);
});

onUnmounted(() => {
  if (marketTimer !== null) {
    window.clearInterval(marketTimer);
    marketTimer = null;
  }
});
</script>

<template>
  <div class="stack">
    <div v-if="errorMsg" class="alert alert-error">{{ errorMsg }}</div>

    <!-- Top Summary Cards -->
    <div class="grid-3">
      <div class="glass-card stack" style="gap: 0.5rem;">
        <div class="row-between">
          <span class="small muted">Wallet</span>
          <span class="pill pill-emerald">{{ walletsLoading ? 'Syncing...' : 'Chain 4613' }}</span>
        </div>
        <template v-if="walletsLoading">
          <div class="skeleton skeleton-stat" />
          <div class="skeleton skeleton-line" />
        </template>
        <template v-else-if="auth.isAuthenticated && wallets.length > 0">
          <div class="stat-value mono wallet-balance" :title="`${wallets[0]?.balance_very ?? '0'} VERY`">
            {{ formatWeiSummary(wallets[0]?.balance_wei ?? '0') }} VERY
          </div>
          <div
            v-if="wallets[0]?.balance_very && formatWeiSummary(wallets[0]?.balance_wei ?? '0') === '< 0.000001'"
            class="small muted mono wallet-exact"
          >
            {{ wallets[0].balance_very }} VERY
          </div>
          <div class="row-between small muted">
            <span class="mono">{{ truncateAddress(wallets[0]?.address) }}</span>
            <button type="button" class="btn btn-secondary btn-sm" :disabled="syncing" @click="refreshPrimaryWallet">
              <RefreshCw :size="13" />
              <span>{{ syncing ? 'Syncing...' : 'Refresh' }}</span>
            </button>
          </div>
          <div v-if="wallets[0]?.is_stale" class="pill pill-amber">
            {{ wallets[0]?.status_note || 'Stale Snapshot — RPC Fallback Shown' }}
          </div>
          <div v-if="wallets[0]?.cooling_off_until && Date.parse(wallets[0].cooling_off_until) > Date.now()" class="small muted">
            Cooldown until {{ formatIsoDate(wallets[0].cooling_off_until) }}
          </div>
        </template>
        <template v-else-if="auth.isAuthenticated">
          <div class="muted small">No wallet linked yet.</div>
          <RouterLink to="/wallet" class="btn btn-primary btn-sm">Link Wallet</RouterLink>
        </template>
        <template v-else>
          <div class="muted small">Sign in to view your VeryChain balance.</div>
          <RouterLink to="/auth" class="btn btn-primary btn-sm">Sign In</RouterLink>
        </template>
      </div>

      <div class="glass-card stack" style="gap: 0.5rem;">
        <div class="row-between">
          <span class="small muted">VERY / NGN Median ({{ windowLabel }})</span>
          <span
            class="pill"
            :class="indicators?.confidence_level === 'normal' ? 'pill-emerald' : 'pill-amber'"
          >
            {{ marketLoading ? 'Loading...' : (indicators?.confidence_level ?? 'insufficient') }}
          </span>
        </div>
        <template v-if="marketLoading && !indicators">
          <div class="skeleton skeleton-stat" />
          <div class="skeleton skeleton-line" />
        </template>
        <template v-else>
          <div class="stat-value mono">
            {{ indicators?.median_price_kobo ? formatKoboToNgn(indicators.median_price_kobo) : '—' }}
          </div>
          <div v-if="indicators?.global_reference" class="small muted">
            Global Peg: <strong class="mono">{{ formatKoboToNgn(indicators.global_reference.reference_kobo_per_very) }}</strong>
            (~${{ (indicators.global_reference.very_usd_micros / 1_000_000).toFixed(4) }})
          </div>
          <div class="row-between small muted">
            <span>VWAP: <strong class="mono">{{ indicators?.vwap_price_kobo ? formatKoboToNgn(indicators.vwap_price_kobo) : '—' }}</strong></span>
            <span>Trades: <strong class="mono">{{ indicators?.trade_count ?? 0 }}</strong> ({{ formatWeiToVery(indicators?.total_volume_wei ?? '0') }} VERY)</span>
          </div>
        </template>
      </div>

      <div class="glass-card stack" style="gap: 0.5rem;">
        <div class="row-between">
          <span class="small muted">P2P Best Rate</span>
          <span class="pill pill-cyan">NGN Rail</span>
        </div>
        <template v-if="marketLoading && !indicators">
          <div class="skeleton skeleton-stat" />
          <div class="skeleton skeleton-line" />
        </template>
        <template v-else>
          <div class="stat-value mono">
            {{ indicators?.best_sell_kobo ? formatKoboToNgn(indicators.best_sell_kobo) : '—' }}
          </div>
          <div class="row-between small muted">
            <span>Best Buy: <strong class="mono">{{ indicators?.best_buy_kobo ? formatKoboToNgn(indicators.best_buy_kobo) : '—' }}</strong></span>
            <span>Spread: <strong class="mono">{{ indicators?.spread_kobo !== null && indicators?.spread_kobo !== undefined ? formatKoboToNgn(indicators.spread_kobo) : '—' }}</strong></span>
          </div>
        </template>
      </div>
    </div>

    <div v-if="indicators?.warning" class="alert alert-warning" style="display: flex; gap: 0.5rem; align-items: center;">
      <ShieldAlert :size="16" />
      <span>{{ indicators.warning }}</span>
    </div>

    <!-- Market Chart + Window Selector -->
    <section class="glass-card stack">
      <div class="row-between">
        <div>
          <h2 class="section-title">Market History ({{ windowLabel }})</h2>
          <p class="small muted" style="margin: 0;">
            Updated {{ formatIsoDate(indicators?.calculated_at) }}
          </p>
        </div>
        <div class="tabs">
          <button type="button" class="tab-btn" :class="{ active: windowLabel === '24h' }" @click="switchWindow('24h')">
            24 Hours
          </button>
          <button type="button" class="tab-btn" :class="{ active: windowLabel === '7d' }" @click="switchWindow('7d')">
            7 Days
          </button>
        </div>
      </div>

      <div v-if="marketLoading && snapshots.length === 0" class="skeleton" style="height: 150px; width: 100%;" />
      <MarketChart v-else :snapshots="snapshots" />
    </section>

    <!-- Quick Hub Actions -->
    <div class="grid-4">
      <RouterLink to="/p2p" class="glass-card action-card">
        <Repeat :size="20" color="#34d399" />
        <strong>P2P Marketplace</strong>
        <span class="small muted">Escrow VERY ↔ NGN bank trading.</span>
      </RouterLink>

      <RouterLink to="/swaps" class="glass-card action-card">
        <ArrowLeftRight :size="20" color="#22d3ee" />
        <strong>Instant Swaps</strong>
        <span class="small muted">Direct VERY ↔ NGN quotes.</span>
      </RouterLink>

      <RouterLink to="/store" class="glass-card action-card">
        <ShoppingBag :size="20" color="#34d399" />
        <strong>VERY Store</strong>
        <span class="small muted">Airtime, data &amp; gift cards.</span>
      </RouterLink>

      <RouterLink to="/earn" class="glass-card action-card">
        <Landmark :size="20" color="#fbbf24" />
        <strong>Earn &amp; Borrowing</strong>
        <span class="small muted">Yield pools &amp; NGN credit.</span>
      </RouterLink>
    </div>
  </div>
</template>

<style scoped>
.action-card {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  transition: transform 0.2s var(--ease-spring), border-color 0.2s;
}

.action-card:hover {
  transform: translateY(-2px);
  border-color: var(--accent-emerald-border);
}

.wallet-balance {
  max-width: 100%;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.wallet-exact {
  font-size: 0.72rem;
  overflow-wrap: anywhere;
  word-break: break-word;
}
</style>
