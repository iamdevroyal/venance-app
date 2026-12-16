<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { ArrowLeftRight, Clock, ShieldAlert } from '@lucide/vue';
import { ApiError, apiRequest } from '@/lib/api';
import { formatKoboToNgn, formatWeiToVery, newIdempotencyKey, parseNgnToKobo, parseVeryToWei } from '@/lib/formatters';

interface SwapConfigInfo {
  enabled: boolean;
  quote_ttl_seconds: number;
  fee_bps: number;
  min_kyc_tier: number;
  min_very_wei: string;
  max_very_wei: string;
  max_deviation_bps: number;
  supported_pairs: string[];
  liquidity_model: string;
}

interface SwapQuote {
  id: number;
  reference: string;
  from_asset: 'VERY' | 'NGN';
  to_asset: 'VERY' | 'NGN';
  rate_kobo_per_very: number;
  input_amount_base_units: string;
  gross_output_base_units: string;
  fee_base_units: string;
  net_output_base_units: string;
  fee_asset: string;
  status: string;
  expires_at: string;
}

interface SwapExecution {
  id: number;
  reference: string;
  status: string;
  settlement_reference: string | null;
  completed_at: string | null;
  quote: SwapQuote;
}

const fromAsset = ref<'VERY' | 'NGN'>('VERY');
const amountInput = ref('10');
const swapInfo = ref<SwapConfigInfo | null>(null);
const indicativeRate = ref<number | null>(null);
const quote = ref<SwapQuote | null>(null);
const executions = ref<SwapExecution[]>([]);
const destAddress = ref('');
const payoutAccountId = ref<number | undefined>(undefined);
const payoutAccounts = ref<Array<{ id: number; bank_name: string; account_number: string }>>([]);

const nowMs = ref(Date.now());
let clockTimer: number | null = null;

const busy = ref(false);
const pageLoading = ref(true);
const errorMsg = ref('');
const successMsg = ref('');

const secondsRemaining = computed(() => {
  if (!quote.value) return 0;
  const diff = Math.floor((Date.parse(quote.value.expires_at) - nowMs.value) / 1000);
  return Math.max(0, diff);
});

const quoteExpired = computed(() => Boolean(quote.value) && secondsRemaining.value <= 0);

async function loadState(): Promise<void> {
  try {
    const [infoRes, execRes, payRes, walRes] = await Promise.all([
      apiRequest<{ config: SwapConfigInfo; indicative_rate_kobo_per_very: number | null }>('/swaps/info', { auth: false }),
      apiRequest<{ data: SwapExecution[] }>('/swaps/executions'),
      apiRequest<{ payout_accounts: Array<{ id: number; bank_name: string; account_number: string }> }>('/payout-accounts'),
      apiRequest<{ wallets: Array<{ address: string }> }>('/wallets'),
    ]);
    swapInfo.value = infoRes.config;
    indicativeRate.value = infoRes.indicative_rate_kobo_per_very;
    executions.value = execRes.data ?? [];
    payoutAccounts.value = payRes.payout_accounts ?? [];
    if (payoutAccounts.value[0] && !payoutAccountId.value) payoutAccountId.value = payoutAccounts.value[0].id;
    if (walRes.wallets?.[0]?.address && !destAddress.value) destAddress.value = walRes.wallets[0].address;
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Unable to load swap state.';
  } finally {
    pageLoading.value = false;
  }
}

async function requestQuote(): Promise<void> {
  errorMsg.value = '';
  successMsg.value = '';
  busy.value = true;
  try {
    const toAsset = fromAsset.value === 'VERY' ? 'NGN' : 'VERY';
    const baseUnits =
      fromAsset.value === 'VERY' ? parseVeryToWei(amountInput.value) : String(parseNgnToKobo(amountInput.value));

    const res = await apiRequest<{ quote: SwapQuote }>('/swaps/quotes', {
      method: 'POST',
      body: {
        from_asset: fromAsset.value,
        to_asset: toAsset,
        input_amount_base_units: baseUnits,
      },
    });
    quote.value = res.quote;
    nowMs.value = Date.now();
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Quote request rejected.';
  } finally {
    busy.value = false;
  }
}

async function executeQuote(): Promise<void> {
  if (!quote.value || quoteExpired.value) return;
  errorMsg.value = '';
  successMsg.value = '';
  busy.value = true;
  try {
    const res = await apiRequest<{ execution: SwapExecution }>(`/swaps/quotes/${quote.value.id}/execute`, {
      method: 'POST',
      idempotencyKey: newIdempotencyKey('swap'),
      body: {
        destination_address: quote.value.to_asset === 'VERY' ? destAddress.value.trim() : undefined,
        payout_account_id: quote.value.to_asset === 'NGN' ? payoutAccountId.value : undefined,
      },
    });
    quote.value = null;
    successMsg.value = `Swap completed (${res.execution.reference})!`;
    await loadState();
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Swap execution failed.';
  } finally {
    busy.value = false;
  }
}

onMounted(async () => {
  await loadState();
  clockTimer = window.setInterval(() => {
    nowMs.value = Date.now();
  }, 1000);
});

onUnmounted(() => {
  if (clockTimer !== null) {
    window.clearInterval(clockTimer);
    clockTimer = null;
  }
});
</script>

<template>
  <div class="stack">
    <div v-if="errorMsg" class="alert alert-error">{{ errorMsg }}</div>
    <div v-if="successMsg" class="alert alert-success">{{ successMsg }}</div>

    <div v-if="!pageLoading && swapInfo && !swapInfo.enabled" class="alert alert-warning" style="display: flex; gap: 0.5rem; align-items: center;">
      <ShieldAlert :size="16" />
      <span>Instant Swaps are temporarily unavailable. Use the P2P Marketplace to trade VERY ↔ NGN.</span>
    </div>

    <div class="grid-2">
      <!-- Request Quote -->
      <section class="glass-card stack">
        <div class="row-between">
          <h1 class="section-title" style="display: flex; align-items: center; gap: 0.45rem;">
            <ArrowLeftRight :size="19" color="#22d3ee" /> Instant Swap
          </h1>
          <span class="pill pill-cyan">VERY ↔ NGN</span>
        </div>

        <div v-if="pageLoading" class="skeleton skeleton-line" />
        <div v-else-if="swapInfo" class="small muted row-between" style="flex-wrap: wrap; gap: 0.5rem;">
          <span>
            Rate: <strong class="mono">{{ indicativeRate ? `${formatKoboToNgn(indicativeRate)}/VERY` : 'Market Indexed' }}</strong>
            • Fee: <strong class="mono">{{ (swapInfo.fee_bps / 100).toFixed(2) }}%</strong>
          </span>
          <span>
            Limits: <strong class="mono">{{ formatWeiToVery(swapInfo.min_very_wei, 2) }} – {{ formatWeiToVery(swapInfo.max_very_wei, 0) }} VERY</strong>
            • Min KYC Tier {{ swapInfo.min_kyc_tier }}
          </span>
        </div>

        <form class="stack" @submit.prevent="requestQuote">
          <div class="tabs">
            <button type="button" class="tab-btn" :class="{ active: fromAsset === 'VERY' }" @click="fromAsset = 'VERY'; quote = null">
              Sell VERY → Receive NGN
            </button>
            <button type="button" class="tab-btn" :class="{ active: fromAsset === 'NGN' }" @click="fromAsset = 'NGN'; quote = null">
              Pay NGN → Buy VERY
            </button>
          </div>

          <div class="field">
            <label>Input Amount ({{ fromAsset }})</label>
            <input v-model="amountInput" class="input mono" required />
          </div>

          <button type="submit" class="btn btn-primary" :disabled="busy || Boolean(swapInfo && !swapInfo.enabled)">
            {{ busy ? 'Locking Quote...' : `Lock ${swapInfo?.quote_ttl_seconds ?? 30}s Swap Quote` }}
          </button>
        </form>
      </section>

      <!-- Active Quote Card -->
      <section class="glass-card stack">
        <h2 class="section-title" style="display: flex; align-items: center; gap: 0.45rem;">
          <Clock :size="17" color="#fbbf24" /> Locked Executable Quote
        </h2>
        <template v-if="quote">
          <div class="row-between small">
            <span class="mono muted">{{ quote.reference }}</span>
            <span class="pill" :class="quoteExpired ? 'pill-rose' : 'pill-amber'">
              {{ quoteExpired ? 'Quote Expired' : `Expires in ${secondsRemaining}s` }}
            </span>
          </div>

          <div class="grid-3 small">
            <div class="box">
              <div class="muted">Quoted Rate</div>
              <strong class="mono">{{ formatKoboToNgn(quote.rate_kobo_per_very) }} / VERY</strong>
            </div>
            <div class="box">
              <div class="muted">Swap Fee</div>
              <strong class="mono">
                {{
                  quote.fee_asset === 'NGN'
                    ? formatKoboToNgn(quote.fee_base_units)
                    : `${formatWeiToVery(quote.fee_base_units)} VERY`
                }}
              </strong>
            </div>
            <div class="box">
              <div class="muted">Net Payout</div>
              <strong class="mono">
                {{
                  quote.to_asset === 'NGN'
                    ? formatKoboToNgn(quote.net_output_base_units)
                    : `${formatWeiToVery(quote.net_output_base_units)} VERY`
                }}
              </strong>
            </div>
          </div>

          <div v-if="quote.to_asset === 'VERY'" class="field">
            <label>Receiving VeryChain Address</label>
            <input v-model="destAddress" class="input mono" required />
          </div>
          <div v-else class="field">
            <label>KYC Name-Matched NGN Bank Account</label>
            <select v-model.number="payoutAccountId" class="select" required>
              <option v-for="acc in payoutAccounts" :key="acc.id" :value="acc.id">
                {{ acc.bank_name }} • {{ acc.account_number }}
              </option>
            </select>
          </div>

          <button type="button" class="btn btn-primary" :disabled="busy || quoteExpired" @click="executeQuote">
            {{ quoteExpired ? 'Quote Expired — Request New Quote' : 'Execute Swap Idempotently' }}
          </button>
        </template>
        <div v-else class="small muted">
          Request a quote to lock platform liquidity and price for execution.
        </div>
      </section>
    </div>

    <!-- History Table -->
    <section class="glass-card stack">
      <h2 class="section-title">Recent Swap Executions</h2>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Reference</th>
              <th>Pair</th>
              <th>Net Output</th>
              <th>Settlement Ref</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="ex in executions" :key="ex.id">
              <td class="mono">{{ ex.reference }}</td>
              <td>{{ ex.quote.from_asset }} → {{ ex.quote.to_asset }}</td>
              <td class="mono">
                {{
                  ex.quote.to_asset === 'NGN'
                    ? formatKoboToNgn(ex.quote.net_output_base_units)
                    : `${formatWeiToVery(ex.quote.net_output_base_units)} VERY`
                }}
              </td>
              <td class="mono small">{{ ex.settlement_reference ?? '—' }}</td>
              <td><span class="pill pill-emerald">{{ ex.status }}</span></td>
            </tr>
            <tr v-if="executions.length === 0">
              <td colspan="5" class="small muted" style="text-align: center; padding: 1.5rem;">
                No swap executions yet.
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>

<style scoped>
.box {
  padding: 0.75rem;
  border-radius: 12px;
  border: 1px solid var(--border-subtle);
  background: rgba(7, 11, 18, 0.65);
}
</style>
