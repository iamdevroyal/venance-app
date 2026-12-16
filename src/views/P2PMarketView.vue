<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { Plus, Repeat, ArrowRight } from '@lucide/vue';
import { ApiError, apiRequest } from '@/lib/api';
import { formatKoboToNgn, formatWeiToVery, parseNgnToKobo, parseVeryToWei } from '@/lib/formatters';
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
  terms: string | null;
  owner?: { id: number; kyc_tier: number };
}

interface PayoutAcc {
  id: number;
  bank_name: string;
  account_number: string;
  kyc_name_matched: boolean;
}

const auth = useAuthStore();
const router = useRouter();

const sideFilter = ref<'all' | 'buy' | 'sell'>('all');
const ads = ref<AdItem[]>([]);
const payoutAccounts = ref<PayoutAcc[]>([]);
const linkedAddress = ref('');

const showCreateAd = ref(false);
const adSide = ref<'sell' | 'buy'>('sell');
const adPriceNgn = ref('150.00');
const adTotalVery = ref('100');
const adMinVery = ref('1');
const adMaxVery = ref('50');
const adPayoutId = ref<number | undefined>(undefined);
const adTerms = ref('Direct NGN bank transfer only. Same KYC name required.');

const selectedAd = ref<AdItem | null>(null);
const orderAmountVery = ref('10');
const orderDestAddress = ref('');
const orderPayoutId = ref<number | undefined>(undefined);
const quickOrderId = ref('');

const busy = ref(false);
const errorMsg = ref('');
const successMsg = ref('');

async function loadData(): Promise<void> {
  try {
    const query = sideFilter.value === 'all' ? '' : `?side=${sideFilter.value}`;
    const res = await apiRequest<{ data: AdItem[] }>(`/p2p/ads${query}`, { auth: false });
    ads.value = res.data ?? [];

    if (auth.isAuthenticated) {
      const [pRes, wRes] = await Promise.all([
        apiRequest<{ payout_accounts: PayoutAcc[] }>('/payout-accounts'),
        apiRequest<{ wallets: Array<{ address: string }> }>('/wallets'),
      ]);
      payoutAccounts.value = pRes.payout_accounts ?? [];
      if (!adPayoutId.value && payoutAccounts.value[0]) {
        adPayoutId.value = payoutAccounts.value[0].id;
        orderPayoutId.value = payoutAccounts.value[0].id;
      }
      if (wRes.wallets?.[0]?.address) {
        linkedAddress.value = wRes.wallets[0].address;
        if (!orderDestAddress.value) {
          orderDestAddress.value = wRes.wallets[0].address;
        }
      }
    }
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Unable to load P2P marketplace.';
  }
}

async function createAd(): Promise<void> {
  errorMsg.value = '';
  successMsg.value = '';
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
    const res = await apiRequest<{ order: { id: number } }>('/p2p/orders', {
      method: 'POST',
      body: {
        advertisement_id: selectedAd.value.id,
        amount_wei: parseVeryToWei(orderAmountVery.value),
        buyer_destination_address: orderDestAddress.value,
        payout_account_id: selectedAd.value.side === 'buy' ? orderPayoutId.value : undefined,
      },
    });
    await router.push(`/p2p/orders/${res.order.id}`);
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Unable to initiate order.';
  } finally {
    busy.value = false;
  }
}

async function openQuickOrder(): Promise<void> {
  if (!quickOrderId.value.trim()) return;
  await router.push(`/p2p/orders/${quickOrderId.value.trim()}`);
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
          <Repeat :size="20" color="#34d399" /> VERY ↔ NGN P2P Marketplace
        </h1>
        <p class="small muted" style="margin: 0;">
          Deterministic shared escrow with locked receiving addresses &amp; KYC name-matched NGN bank transfers.
        </p>
      </div>

      <div style="display: flex; gap: 0.5rem; flex-wrap: wrap;">
        <div style="display: flex; gap: 0.35rem;">
          <input v-model="quickOrderId" class="input mono" style="width: 120px; padding: 0.4rem 0.65rem;" placeholder="Order ID" />
          <button type="button" class="btn btn-secondary btn-sm" @click="openQuickOrder">Open Room</button>
        </div>
        <button v-if="auth.isAuthenticated" type="button" class="btn btn-primary btn-sm" @click="showCreateAd = !showCreateAd">
          <Plus :size="15" /> {{ showCreateAd ? 'Close Form' : 'Post Ad' }}
        </button>
      </div>
    </div>

    <!-- Create Advertisement Panel -->
    <section v-if="showCreateAd" class="glass-card stack">
      <h2 class="section-title">Publish P2P Advertisement</h2>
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
            <input v-model="adPriceNgn" class="input mono" required />
          </div>
          <div class="field">
            <label>Total Quantity (VERY)</label>
            <input v-model="adTotalVery" class="input mono" required />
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

      <div class="table-wrap">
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
                <button
                  type="button"
                  class="btn btn-primary btn-sm"
                  :disabled="!auth.isAuthenticated"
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
  </div>
</template>
