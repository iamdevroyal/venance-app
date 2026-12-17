<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { Plus, Repeat, ArrowRight, AlertTriangle } from '@lucide/vue';
import { ApiError, apiRequest } from '@/lib/api';
import { formatKoboToNgn, formatWeiSummary, formatWeiToVery, parseNgnToKobo, parseVeryToWei } from '@/lib/formatters';
import { useAuthStore } from '@/stores/auth';

interface AdItem {
  id: number;
  user_id: number;
  side: 'buy' | 'sell';
  price_kobo_per_very: number;
  total_quantity_wei: string;
  available_quantity_wei: string;
  min_order_wei: string;
  max_order_wei: string;
  status?: 'active' | 'paused' | 'closed';
  terms: string | null;
  owner?: { id: number; kyc_tier: number };
}

interface OrderSummary {
  id: number;
  reference: string;
  status: string;
  very_seller_id: number;
  very_buyer_id: number;
  base_very_amount_wei: string;
  fiat_amount_kobo: number;
  created_at?: string | null;
}

interface PayoutAcc {
  id: number;
  bank_name: string;
  account_number: string;
  kyc_name_matched: boolean;
}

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

const auth = useAuthStore();
const router = useRouter();

const sideFilter = ref<'all' | 'buy' | 'sell'>('all');
const ads = ref<AdItem[]>([]);
const myAds = ref<AdItem[]>([]);
const myOrders = ref<OrderSummary[]>([]);
const payoutAccounts = ref<PayoutAcc[]>([]);
const linkedAddress = ref('');
const walletBalanceWei = ref('0');

const showCreateAd = ref(false);
const adSide = ref<'sell' | 'buy'>('sell');
const adPriceNgn = ref('4.79');
const adPriceTouched = ref(false);
const globalRef = ref<GlobalPriceReference | null>(null);
const adTotalVery = ref('100');
const adMinVery = ref('1');
const adMaxVery = ref('50');
const adPayoutId = ref<number | undefined>(undefined);
const adTerms = ref('Direct NGN bank transfer only. Same KYC name required.');

const selectedAd = ref<AdItem | null>(null);
const orderAmountVery = ref('10');
const orderDestAddress = ref('');
const orderPayoutId = ref<number | undefined>(undefined);
const quickOrderRef = ref('');

const busy = ref(false);
const pageLoading = ref(true);
const errorMsg = ref('');
const successMsg = ref('');

const hasLinkedWallet = computed(() => linkedAddress.value !== '');
const walletBalanceDisplay = computed(() => formatWeiSummary(walletBalanceWei.value));
const sellExceedsWalletBalance = computed(() => {
  if (adSide.value !== 'sell' || !hasLinkedWallet.value) return false;
  try {
    const reqWei = BigInt(parseVeryToWei(adTotalVery.value || '0'));
    return reqWei > BigInt(walletBalanceWei.value || '0');
  } catch {
    return false;
  }
});

async function loadData(): Promise<void> {
  try {
    const query = sideFilter.value === 'all' ? '' : `?side=${sideFilter.value}`;
    const [res, indRes] = await Promise.all([
      apiRequest<{ data: AdItem[] }>(`/p2p/ads${query}`, { auth: false }),
      apiRequest<{ global_reference?: GlobalPriceReference }>('/market/indicators?window=24h', {
        auth: false,
      }).catch(() => ({ global_reference: undefined })),
    ]);
    ads.value = res.data ?? [];
    if (indRes.global_reference) {
      globalRef.value = indRes.global_reference;
      if (!adPriceTouched.value || indRes.global_reference.band_mode === 'fixed_peg') {
        adPriceNgn.value = (indRes.global_reference.reference_kobo_per_very / 100).toFixed(2);
      }
    }

    if (auth.isAuthenticated) {
      const [pRes, wRes, myAdsRes, myOrdersRes] = await Promise.all([
        apiRequest<{ payout_accounts: PayoutAcc[] }>('/payout-accounts'),
        apiRequest<{ wallets: Array<{ address: string; balance_wei?: string }> }>('/wallets'),
        apiRequest<{ advertisements: AdItem[] }>('/p2p/my-ads'),
        apiRequest<{ orders: OrderSummary[] }>('/p2p/orders'),
      ]);
      payoutAccounts.value = pRes.payout_accounts ?? [];
      myAds.value = myAdsRes.advertisements ?? [];
      myOrders.value = myOrdersRes.orders ?? [];
      if (!adPayoutId.value && payoutAccounts.value[0]) {
        adPayoutId.value = payoutAccounts.value[0].id;
        orderPayoutId.value = payoutAccounts.value[0].id;
      }
      if (wRes.wallets?.[0]?.address) {
        linkedAddress.value = wRes.wallets[0].address;
        walletBalanceWei.value = wRes.wallets[0].balance_wei ?? '0';
        if (!orderDestAddress.value) {
          orderDestAddress.value = wRes.wallets[0].address;
        }
      } else {
        linkedAddress.value = '';
        walletBalanceWei.value = '0';
      }
    } else {
      myAds.value = [];
      myOrders.value = [];
    }
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Unable to load P2P marketplace.';
  } finally {
    pageLoading.value = false;
  }
}

async function createAd(): Promise<void> {
  errorMsg.value = '';
  successMsg.value = '';
  if (!hasLinkedWallet.value) {
    errorMsg.value = 'Link your VeryChain wallet in Wallet first before posting an ad.';
    return;
  }
  if (sellExceedsWalletBalance.value) {
    errorMsg.value = `Quantity exceeds your linked wallet balance (${walletBalanceDisplay.value} VERY).`;
    return;
  }
  busy.value = true;
  try {
    await apiRequest('/p2p/ads', {
      method: 'POST',
      body: {
        side: adSide.value,
        price_kobo_per_very: parseNgnToKobo(adPriceNgn.value),
        total_quantity_wei: parseVeryToWei(adTotalVery.value),
        min_order_wei: parseVeryToWei(adMinVery.value),
        max_order_wei: parseVeryToWei(adMaxVery.value),
        payout_account_id: adSide.value === 'sell' ? adPayoutId.value : undefined,
        terms: adTerms.value,
      },
    });
    showCreateAd.value = false;
    successMsg.value = 'P2P advertisement published to orderbook.';
    await loadData();
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Failed to publish advertisement.';
  } finally {
    busy.value = false;
  }
}

async function submitOrder(): Promise<void> {
  if (!selectedAd.value) return;
  errorMsg.value = '';
  busy.value = true;
  try {
    const res = await apiRequest<{ order: { id: number; reference: string } }>('/p2p/orders', {
      method: 'POST',
      body: {
        advertisement_id: selectedAd.value.id,
        amount_wei: parseVeryToWei(orderAmountVery.value),
        buyer_destination_address: orderDestAddress.value,
        payout_account_id: selectedAd.value.side === 'buy' ? orderPayoutId.value : undefined,
      },
    });
    await router.push(`/p2p/orders/${res.order.reference || res.order.id}`);
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Unable to initiate order.';
  } finally {
    busy.value = false;
  }
}

async function updateAdStatus(adId: number, status: 'active' | 'paused' | 'closed'): Promise<void> {
  errorMsg.value = '';
  successMsg.value = '';
  busy.value = true;
  try {
    await apiRequest(`/p2p/ads/${adId}/status`, { method: 'PATCH', body: { status } });
    successMsg.value = `Advertisement #${adId} marked ${status}.`;
    await loadData();
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Unable to update advertisement status.';
  } finally {
    busy.value = false;
  }
}

async function openQuickOrder(): Promise<void> {
  const clean = quickOrderRef.value.trim();
  if (!clean) return;
  await router.push(`/p2p/orders/${encodeURIComponent(clean)}`);
}

onMounted(loadData);
</script>

<template>
  <div class="stack">
    <div v-if="errorMsg" class="alert alert-error">{{ errorMsg }}</div>
    <div v-if="successMsg" class="alert alert-success">{{ successMsg }}</div>

    <!-- Header Bar -->
    <div class="glass-card row-between">
      <div>
        <h1 class="section-title" style="display: flex; align-items: center; gap: 0.45rem;">
          <Repeat :size="20" color="#34d399" /> P2P Marketplace
        </h1>
        <p class="small muted" style="margin: 0;">
          Escrow-protected VERY ↔ NGN bank trading.
        </p>
      </div>

      <div style="display: flex; gap: 0.5rem; flex-wrap: wrap;">
        <div style="display: flex; gap: 0.35rem;">
          <input v-model="quickOrderRef" class="input mono" style="width: 170px; padding: 0.4rem 0.65rem;" placeholder="Order Ref (e.g. VN-...)" />
          <button type="button" class="btn btn-secondary btn-sm" @click="openQuickOrder">Open Room</button>
        </div>
        <button
          v-if="auth.isAuthenticated"
          type="button"
          class="btn btn-primary btn-sm"
          :disabled="!hasLinkedWallet && !showCreateAd"
          @click="showCreateAd = !showCreateAd"
        >
          <Plus :size="15" /> {{ showCreateAd ? 'Close Form' : 'Post Ad' }}
        </button>
      </div>
    </div>

    <div
      v-if="auth.isAuthenticated && !pageLoading && !hasLinkedWallet"
      class="alert alert-warning row-between"
      style="gap: 0.75rem;"
    >
      <div style="display: flex; align-items: center; gap: 0.5rem;">
        <AlertTriangle :size="16" />
        <span>Link a VeryChain wallet address before posting P2P ads or opening trade orders.</span>
      </div>
      <RouterLink to="/wallet" class="btn btn-secondary btn-sm">Link Wallet</RouterLink>
    </div>

    <!-- Create Advertisement Panel -->
    <section v-if="showCreateAd" class="glass-card stack">
      <div class="row-between" style="flex-wrap: wrap; gap: 0.5rem;">
        <h2 class="section-title">Publish P2P Advertisement</h2>
        <button
          v-if="globalRef"
          type="button"
          class="btn btn-secondary btn-sm"
          @click="
            adPriceNgn = (globalRef.reference_kobo_per_very / 100).toFixed(2);
            adPriceTouched = true;
          "
        >
          Use Global Price ({{ formatKoboToNgn(globalRef.reference_kobo_per_very) }})
        </button>
      </div>
      <div v-if="globalRef && globalRef.band_mode !== 'off'" class="alert alert-warning small">
        <strong>Global Price Reference:</strong>
        <span class="mono">${{ (globalRef.very_usd_micros / 1_000_000).toFixed(4) }}</span>
        ≈ <strong class="mono">{{ formatKoboToNgn(globalRef.reference_kobo_per_very) }}/VERY</strong>
        <template v-if="globalRef.band_mode === 'fixed_peg'">
          • Fixed peg active (exact global price only).
        </template>
        <template v-else-if="globalRef.min_allowed_kobo && globalRef.max_allowed_kobo">
          • Allowed P2P Range:
          <strong class="mono">{{ formatKoboToNgn(globalRef.min_allowed_kobo) }} – {{ formatKoboToNgn(globalRef.max_allowed_kobo) }}</strong>
          (±{{ (globalRef.collar_bps / 100).toFixed(0) }}%)
        </template>
      </div>
      <form class="stack" @submit.prevent="createAd">
        <div class="grid-3">
          <div class="field">
            <label>Order Side</label>
            <select v-model="adSide" class="select">
              <option value="sell">Sell VERY for NGN</option>
              <option value="buy">Buy VERY with NGN</option>
            </select>
          </div>
          <div class="field">
            <label>Price per VERY (NGN)</label>
            <input
              v-model="adPriceNgn"
              class="input mono"
              :readonly="globalRef?.band_mode === 'fixed_peg'"
              required
              @input="adPriceTouched = true"
            />
          </div>
          <div class="field">
            <label>Total Quantity (VERY)</label>
            <input v-model="adTotalVery" class="input mono" required />
            <div v-if="adSide === 'sell'" class="small muted" style="margin-top: 0.25rem;">
              Wallet balance: <strong class="mono">{{ walletBalanceDisplay }} VERY</strong>
              <span v-if="sellExceedsWalletBalance" style="color: var(--accent-rose); font-weight: 600;">
                • Exceeds balance
              </span>
            </div>
          </div>
        </div>
        <div class="grid-3">
          <div class="field">
            <label>Min Order (VERY)</label>
            <input v-model="adMinVery" class="input mono" required />
          </div>
          <div class="field">
            <label>Max Order (VERY)</label>
            <input v-model="adMaxVery" class="input mono" required />
          </div>
          <div v-if="adSide === 'sell'" class="field">
            <label>NGN Payout Bank Account</label>
            <select v-model.number="adPayoutId" class="select" required>
              <option v-for="acc in payoutAccounts" :key="acc.id" :value="acc.id">
                {{ acc.bank_name }} • {{ acc.account_number }}
              </option>
            </select>
          </div>
        </div>
        <div class="field">
          <label>Trade Terms</label>
          <input v-model="adTerms" class="input" />
        </div>
        <button type="submit" class="btn btn-primary btn-sm" :disabled="busy">Publish Advertisement</button>
      </form>
    </section>

    <!-- Selected Ad Trade Initiation -->
    <section v-if="selectedAd" class="glass-card stack">
      <div class="row-between">
        <h2 class="section-title">
          {{ selectedAd.side === 'sell' ? 'Buy VERY from Maker' : 'Sell VERY to Maker' }} #{{ selectedAd.id }}
          @ {{ formatKoboToNgn(selectedAd.price_kobo_per_very) }}/VERY
        </h2>
        <button type="button" class="btn btn-secondary btn-sm" @click="selectedAd = null">Cancel</button>
      </div>
      <form class="grid-3" @submit.prevent="submitOrder">
        <div class="field">
          <label>VERY Quantity</label>
          <input v-model="orderAmountVery" class="input mono" required />
        </div>
        <div class="field">
          <label>Buyer Receiving Address (VeryChain 0x...)</label>
          <input v-model="orderDestAddress" class="input mono" placeholder="0x..." required />
        </div>
        <div v-if="selectedAd.side === 'buy'" class="field">
          <label>Your NGN Payout Account</label>
          <select v-model.number="orderPayoutId" class="select" required>
            <option v-for="acc in payoutAccounts" :key="acc.id" :value="acc.id">
              {{ acc.bank_name }} • {{ acc.account_number }}
            </option>
          </select>
        </div>
        <div style="display: flex; align-items: end;">
          <button type="submit" class="btn btn-primary" :disabled="busy" style="width: 100%;">
            <span>Initiate Escrow Order</span>
            <ArrowRight :size="15" />
          </button>
        </div>
      </form>
    </section>

    <!-- Orderbook Table -->
    <section class="glass-card stack">
      <div class="row-between">
        <div class="tabs">
          <button type="button" class="tab-btn" :class="{ active: sideFilter === 'all' }" @click="sideFilter = 'all'; loadData()">All</button>
          <button type="button" class="tab-btn" :class="{ active: sideFilter === 'sell' }" @click="sideFilter = 'sell'; loadData()">Buy VERY</button>
          <button type="button" class="tab-btn" :class="{ active: sideFilter === 'buy' }" @click="sideFilter = 'buy'; loadData()">Sell VERY</button>
        </div>
        <span class="small muted">{{ ads.length }} active offers</span>
      </div>

      <div v-if="pageLoading" class="stack">
        <div class="skeleton" style="height: 44px; width: 100%;" />
        <div class="skeleton" style="height: 44px; width: 100%;" />
      </div>
      <div v-else class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Offer</th>
              <th>Side</th>
              <th>Price (NGN)</th>
              <th>Available</th>
              <th>Limits (VERY)</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="ad in ads" :key="ad.id">
              <td>
                <strong>Maker #{{ ad.user_id }}</strong>
                <div class="small muted">KYC Tier {{ ad.owner?.kyc_tier ?? 1 }}</div>
                <div v-if="ad.terms" class="small muted" style="max-width: 240px;">{{ ad.terms }}</div>
              </td>
              <td>
                <span class="pill" :class="ad.side === 'sell' ? 'pill-emerald' : 'pill-cyan'">
                  {{ ad.side === 'sell' ? 'Maker Sells VERY' : 'Maker Buys VERY' }}
                </span>
              </td>
              <td class="mono">{{ formatKoboToNgn(ad.price_kobo_per_very) }}</td>
              <td class="mono">{{ formatWeiToVery(ad.available_quantity_wei) }} VERY</td>
              <td class="mono small">{{ formatWeiToVery(ad.min_order_wei, 2) }} – {{ formatWeiToVery(ad.max_order_wei, 2) }}</td>
              <td>
                <span v-if="auth.user?.id === ad.user_id" class="pill pill-cyan">Your Ad</span>
                <button
                  v-else
                  type="button"
                  class="btn btn-primary btn-sm"
                  :disabled="!auth.isAuthenticated || !hasLinkedWallet"
                  @click="selectedAd = ad"
                >
                  Trade
                </button>
              </td>
            </tr>
            <tr v-if="ads.length === 0">
              <td colspan="6" class="small muted" style="text-align: center; padding: 1.5rem;">
                No active P2P advertisements found for this filter.
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- My Orders & My Posted Ads -->
    <div v-if="auth.isAuthenticated" class="grid-2">
      <section class="glass-card stack">
        <div class="row-between">
          <h2 class="section-title">My P2P Orders</h2>
          <span class="small muted">{{ myOrders.length }} orders</span>
        </div>
        <div v-if="myOrders.length === 0" class="small muted">You have not initiated or received any P2P orders yet.</div>
        <div v-for="o in myOrders" :key="o.id" class="row-between wallet-item">
          <div>
            <div class="mono" style="font-weight: 600;">{{ o.reference }}</div>
            <div class="small muted">
              {{ auth.user?.id === o.very_seller_id ? 'Selling' : 'Buying' }}
              <strong class="mono">{{ formatWeiToVery(o.base_very_amount_wei) }} VERY</strong>
              ↔ <strong class="mono">{{ formatKoboToNgn(o.fiat_amount_kobo) }}</strong>
            </div>
          </div>
          <div style="display: flex; align-items: center; gap: 0.45rem;">
            <span class="pill pill-cyan">{{ o.status }}</span>
            <RouterLink :to="`/p2p/orders/${o.reference}`" class="btn btn-secondary btn-sm">Room</RouterLink>
          </div>
        </div>
      </section>

      <section class="glass-card stack">
        <div class="row-between">
          <h2 class="section-title">My Advertisements</h2>
          <span class="small muted">{{ myAds.length }} ads</span>
        </div>
        <div v-if="myAds.length === 0" class="small muted">You have not published any P2P advertisements yet.</div>
        <div v-for="ad in myAds" :key="ad.id" class="row-between wallet-item">
          <div>
            <div>
              <strong>#{{ ad.id }} {{ ad.side === 'sell' ? 'Sell VERY' : 'Buy VERY' }}</strong>
              • <span class="mono">{{ formatKoboToNgn(ad.price_kobo_per_very) }}</span>
            </div>
            <div class="small muted">
              Avail: <span class="mono">{{ formatWeiToVery(ad.available_quantity_wei) }} VERY</span>
              • Status: <span class="mono">{{ ad.status ?? 'active' }}</span>
            </div>
          </div>
          <div style="display: flex; gap: 0.35rem; flex-wrap: wrap;">
            <button
              v-if="ad.status === 'active'"
              type="button"
              class="btn btn-secondary btn-sm"
              :disabled="busy"
              @click="updateAdStatus(ad.id, 'paused')"
            >
              Pause
            </button>
            <button
              v-if="ad.status === 'paused'"
              type="button"
              class="btn btn-primary btn-sm"
              :disabled="busy"
              @click="updateAdStatus(ad.id, 'active')"
            >
              Resume
            </button>
            <button
              v-if="ad.status !== 'closed'"
              type="button"
              class="btn btn-danger btn-sm"
              :disabled="busy"
              @click="updateAdStatus(ad.id, 'closed')"
            >
              Close
            </button>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.wallet-item {
  padding: 0.7rem 0.85rem;
  border-radius: 12px;
  border: 1px solid var(--border-subtle);
  background: rgba(7, 11, 18, 0.65);
}
</style>
