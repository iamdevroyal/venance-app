<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ShoppingBag, CheckCircle2 } from '@lucide/vue';
import { ApiError, apiRequest } from '@/lib/api';
import { formatKoboToNgn, newIdempotencyKey, parseNgnToKobo } from '@/lib/formatters';
import { useAuthStore } from '@/stores/auth';

interface StoreProduct {
  id: number;
  code: string;
  provider_code: string;
  category: string;
  name: string;
  description: string;
  denomination_type: 'fixed' | 'range';
  min_amount_kobo: number;
  max_amount_kobo: number;
  fixed_amount_kobo: number | null;
  fee_bps: number;
  delivery_expectation: string;
  accepts_very: boolean;
  accepts_ngn: boolean;
}

interface StoreOrder {
  id: number;
  reference: string;
  category: string;
  payment_method: 'ngn' | 'very_escrow';
  recipient_identifier: string;
  total_ngn_kobo: number;
  expected_very_deposit_wei: string | null;
  escrow_address: string | null;
  payment_reference: string | null;
  status: string;
  receipt_payload: {
    provider_receipt?: { voucher_or_token?: string | null };
  } | null;
  product?: { name: string };
}

const auth = useAuthStore();
const storeEnabled = ref(false);
const products = ref<StoreProduct[]>([]);
const orders = ref<StoreOrder[]>([]);
const catFilter = ref('all');

const selectedProduct = ref<StoreProduct | null>(null);
const amountNgn = ref('1000');
const paymentMethod = ref<'ngn' | 'very_escrow'>('ngn');
const recipient = ref('');

const activeOrder = ref<StoreOrder | null>(null);
const paystackRef = ref('');
const veryTxHash = ref('');

const busy = ref(false);
const pageLoading = ref(true);
const errorMsg = ref('');
const successMsg = ref('');

const filteredProducts = computed(() =>
  catFilter.value === 'all' ? products.value : products.value.filter((p) => p.category === catFilter.value),
);

const checkoutPreview = computed(() => {
  if (!selectedProduct.value) return null;
  const baseKobo = parseNgnToKobo(amountNgn.value);
  const feeKobo = Math.round((baseKobo * selectedProduct.value.fee_bps) / 10000);
  return { baseKobo, feeKobo, totalKobo: baseKobo + feeKobo };
});

async function loadCatalogue(): Promise<void> {
  try {
    const cat = await apiRequest<{ enabled: boolean; products: StoreProduct[] }>('/store/products', { auth: false });
    storeEnabled.value = cat.enabled;
    products.value = cat.products ?? [];

    if (auth.isAuthenticated) {
      const ord = await apiRequest<{ data: StoreOrder[] }>('/store/orders');
      orders.value = ord.data ?? [];
    }
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Unable to load VERY Store.';
  } finally {
    pageLoading.value = false;
  }
}

function selectProduct(p: StoreProduct): void {
  selectedProduct.value = p;
  amountNgn.value = String((p.fixed_amount_kobo ?? p.min_amount_kobo) / 100);
  if (p.accepts_ngn) {
    paymentMethod.value = 'ngn';
  } else if (p.accepts_very) {
    paymentMethod.value = 'very_escrow';
  }
}

async function createOrder(): Promise<void> {
  if (!selectedProduct.value) return;
  errorMsg.value = '';
  successMsg.value = '';
  busy.value = true;
  try {
    const res = await apiRequest<{ order: StoreOrder }>('/store/orders', {
      method: 'POST',
      idempotencyKey: newIdempotencyKey('str'),
      body: {
        product_id: selectedProduct.value.id,
        denomination_kobo: parseNgnToKobo(amountNgn.value),
        quantity: 1,
        payment_method: paymentMethod.value,
        recipient_identifier: recipient.value,
      },
    });
    activeOrder.value = res.order;
    paystackRef.value = res.order.payment_reference ?? '';
    await loadCatalogue();
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Could not create store order.';
  } finally {
    busy.value = false;
  }
}

async function initPaystack(): Promise<void> {
  if (!activeOrder.value) return;
  errorMsg.value = '';
  busy.value = true;
  try {
    const res = await apiRequest<{ payment: { reference: string; authorization_url: string } }>(
      `/store/orders/${activeOrder.value.id}/pay-ngn/initialize`,
      { method: 'POST' },
    );
    paystackRef.value = res.payment.reference;
    successMsg.value = `Paystack checkout initialized (Ref: ${res.payment.reference}). Open ${res.payment.authorization_url} in live mode.`;
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Paystack initialization failed.';
  } finally {
    busy.value = false;
  }
}

async function confirmNgnPay(): Promise<void> {
  if (!activeOrder.value) return;
  errorMsg.value = '';
  busy.value = true;
  try {
    const res = await apiRequest<{ order: StoreOrder }>(`/store/orders/${activeOrder.value.id}/pay-ngn`, {
      method: 'POST',
      idempotencyKey: newIdempotencyKey('strpay'),
      body: { payment_reference: paystackRef.value || undefined },
    });
    activeOrder.value = res.order;
    successMsg.value = `Order ${res.order.reference} status: ${res.order.status}`;
    await loadCatalogue();
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'NGN payment verification failed.';
  } finally {
    busy.value = false;
  }
}

async function verifyVeryTx(): Promise<void> {
  if (!activeOrder.value) return;
  errorMsg.value = '';
  busy.value = true;
  try {
    const res = await apiRequest<{ order: StoreOrder }>(`/store/orders/${activeOrder.value.id}/deposit-hash`, {
      method: 'POST',
      body: { tx_hash: veryTxHash.value },
    });
    activeOrder.value = res.order;
    successMsg.value = `Order ${res.order.reference} status: ${res.order.status}`;
    await loadCatalogue();
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'VERY deposit verification failed.';
  } finally {
    busy.value = false;
  }
}

onMounted(loadCatalogue);
</script>

<template>
  <div class="stack">
    <div v-if="!pageLoading && !storeEnabled" class="alert alert-warning">
      VERY Store checkout is launching soon. Browse available products below.
    </div>
    <div v-if="errorMsg" class="alert alert-error">{{ errorMsg }}</div>
    <div v-if="successMsg" class="alert alert-success">{{ successMsg }}</div>

    <!-- Category Tabs -->
    <div class="glass-card row-between">
      <div>
        <h1 class="section-title" style="display: flex; align-items: center; gap: 0.45rem;">
          <ShoppingBag :size="19" color="#34d399" /> VERY Store
        </h1>
        <p class="small muted" style="margin: 0;">Airtime, mobile data &amp; gift cards via NGN or VERY.</p>
      </div>
      <div class="tabs">
        <button type="button" class="tab-btn" :class="{ active: catFilter === 'all' }" @click="catFilter = 'all'">All</button>
        <button type="button" class="tab-btn" :class="{ active: catFilter === 'airtime' }" @click="catFilter = 'airtime'">Airtime</button>
        <button type="button" class="tab-btn" :class="{ active: catFilter === 'data' }" @click="catFilter = 'data'">Data</button>
        <button type="button" class="tab-btn" :class="{ active: catFilter === 'gift_card' }" @click="catFilter = 'gift_card'">Gift Cards</button>
      </div>
    </div>

    <!-- Product Cards -->
    <div v-if="pageLoading" class="grid-3">
      <div v-for="n in 3" :key="n" class="glass-card stack">
        <div class="skeleton skeleton-line" />
        <div class="skeleton skeleton-stat" />
      </div>
    </div>
    <div v-else class="grid-3">
      <div v-for="p in filteredProducts" :key="p.id" class="glass-card stack" style="gap: 0.55rem;">
        <div class="row-between">
          <span class="pill pill-cyan">{{ p.category }}</span>
          <span class="small muted mono">{{ p.provider_code }}</span>
        </div>
        <strong>{{ p.name }}</strong>
        <p class="small muted" style="margin: 0;">{{ p.description }}</p>
        <div class="small muted">
          Price: <strong class="mono">{{ formatKoboToNgn(p.min_amount_kobo) }}</strong>
          <template v-if="p.denomination_type === 'range'">– {{ formatKoboToNgn(p.max_amount_kobo) }}</template>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" :disabled="!auth.isAuthenticated" @click="selectProduct(p)">
          Select Product
        </button>
      </div>
    </div>

    <!-- Checkout Panel -->
    <section v-if="selectedProduct" class="glass-card stack">
      <div class="row-between">
        <h2 class="section-title">Checkout: {{ selectedProduct.name }}</h2>
        <span class="pill pill-cyan">{{ selectedProduct.delivery_expectation }}</span>
      </div>
      <form class="grid-3" @submit.prevent="createOrder">
        <div class="field">
          <label>Denomination (NGN)</label>
          <input
            v-model="amountNgn"
            class="input mono"
            :disabled="selectedProduct.denomination_type === 'fixed'"
            required
          />
        </div>
        <div class="field">
          <label>Payment Rail</label>
          <select v-model="paymentMethod" class="select">
            <option v-if="selectedProduct.accepts_ngn" value="ngn">NGN via Paystack</option>
            <option v-if="selectedProduct.accepts_very" value="very_escrow">VERY Shared Escrow</option>
          </select>
        </div>
        <div class="field">
          <label>{{ selectedProduct.category === 'gift_card' ? 'Recipient Email' : 'Nigerian Phone Number' }}</label>
          <input v-model="recipient" class="input mono" placeholder="0803... or email" required />
        </div>
        <div v-if="checkoutPreview" class="small muted" style="grid-column: 1 / -1;">
          Face Value: <strong class="mono">{{ formatKoboToNgn(checkoutPreview.baseKobo) }}</strong>
          • Service Fee ({{ (selectedProduct.fee_bps / 100).toFixed(2) }}%): <strong class="mono">{{ formatKoboToNgn(checkoutPreview.feeKobo) }}</strong>
          • Est. Total: <strong class="mono">{{ formatKoboToNgn(checkoutPreview.totalKobo) }}</strong>
        </div>
        <button type="submit" class="btn btn-primary" :disabled="busy || !storeEnabled">Place Order</button>
      </form>
    </section>

    <!-- Active Payment Action -->
    <section v-if="activeOrder && activeOrder.status === 'payment_pending'" class="glass-card stack">
      <div class="row-between">
        <h3 style="margin: 0;">Complete Payment for {{ activeOrder.reference }}</h3>
        <span class="pill pill-amber">Total: {{ formatKoboToNgn(activeOrder.total_ngn_kobo) }}</span>
      </div>
      <template v-if="activeOrder.payment_method === 'ngn'">
        <div style="display: flex; gap: 0.5rem; flex-wrap: wrap;">
          <button type="button" class="btn btn-secondary btn-sm" :disabled="busy" @click="initPaystack">
            1. Initialize Paystack Session
          </button>
          <input v-model="paystackRef" class="input mono" style="flex: 1 1 200px; min-width: 0;" placeholder="Paystack reference" />
          <button type="button" class="btn btn-primary btn-sm" :disabled="busy" @click="confirmNgnPay">
            2. Verify &amp; Fulfil
          </button>
        </div>
      </template>
      <template v-else>
        <div class="small muted">
          Send <strong class="mono">{{ activeOrder.expected_very_deposit_wei }} wei</strong> to
          <strong class="mono">{{ activeOrder.escrow_address }}</strong>, then submit tx hash:
        </div>
        <div style="display: flex; gap: 0.5rem; flex-wrap: wrap;">
          <input v-model="veryTxHash" class="input mono" style="flex: 1 1 220px; min-width: 0;" placeholder="0x... VeryChain tx hash" />
          <button type="button" class="btn btn-primary btn-sm" :disabled="busy" @click="verifyVeryTx">Verify &amp; Fulfil</button>
        </div>
      </template>
    </section>

    <!-- Store Order History -->
    <section v-if="orders.length > 0" class="glass-card stack">
      <h2 class="section-title">Order History &amp; Receipts</h2>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Reference</th>
              <th>Product</th>
              <th>Recipient</th>
              <th>Total</th>
              <th>Status / Voucher</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="o in orders" :key="o.id">
              <td class="mono">{{ o.reference }}</td>
              <td>{{ o.product?.name ?? o.category }}</td>
              <td class="mono">{{ o.recipient_identifier }}</td>
              <td class="mono">{{ formatKoboToNgn(o.total_ngn_kobo) }}</td>
              <td>
                <span class="pill" :class="o.status === 'fulfilled' ? 'pill-emerald' : 'pill-amber'">
                  <CheckCircle2 v-if="o.status === 'fulfilled'" :size="12" /> {{ o.status }}
                </span>
                <div v-if="o.receipt_payload?.provider_receipt?.voucher_or_token" class="mono small" style="margin-top: 0.25rem;">
                  PIN: {{ o.receipt_payload.provider_receipt.voucher_or_token }}
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>
