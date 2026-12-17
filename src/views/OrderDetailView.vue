<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { Copy, RefreshCw, Send, ShieldAlert, ShieldCheck } from '@lucide/vue';
import { ApiError, apiRequest } from '@/lib/api';
import { formatIsoDate, formatKoboToNgn, formatWeiToVery, newIdempotencyKey } from '@/lib/formatters';
import { useAuthStore } from '@/stores/auth';

interface OrderDetail {
  id: number;
  reference: string;
  status: string;
  very_seller_id: number;
  very_buyer_id: number;
  seller_linked_address: string;
  buyer_destination_address: string;
  escrow_address: string;
  price_kobo_per_very: number;
  base_very_amount_wei: string;
  unique_suffix_wei: string;
  expected_deposit_wei: string;
  fiat_amount_kobo: number;
  fee_wei: string;
  deposit_deadline_at: string | null;
  payment_deadline_at: string | null;
  ngn_payout_instructions: {
    bank_code?: string;
    bank_name: string;
    account_number: string;
    account_name: string;
  } | null;
  escrow_deposit?: {
    tx_hash?: string;
    confirmations?: number;
    status?: string;
  } | null;
  escrow_release?: {
    tx_hash?: string | null;
    status?: string;
  } | null;
}

interface ChatMessage {
  id: number;
  sender_id: number;
  body: string;
  created_at: string;
}

const route = useRoute();
const auth = useAuthStore();
const orderId = route.params.id as string;

const order = ref<OrderDetail | null>(null);
const messages = ref<ChatMessage[]>([]);
let pollTimer: number | null = null;

const txHash = ref('');
const paymentRef = ref('');
const paymentNotes = ref('');
const chatInput = ref('');
const disputeReason = ref('fiat_not_received');
const disputeDesc = ref('');

const busy = ref(false);
const errorMsg = ref('');
const successMsg = ref('');

async function loadOrder(): Promise<void> {
  try {
    const [ordRes, msgRes] = await Promise.all([
      apiRequest<{ order: OrderDetail }>(`/p2p/orders/${orderId}`),
      apiRequest<{ messages: ChatMessage[] }>(`/p2p/orders/${orderId}/messages`),
    ]);
    order.value = ordRes.order;
    messages.value = msgRes.messages ?? [];
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Unable to load order room.';
  }
}

async function submitDepositHash(): Promise<void> {
  errorMsg.value = '';
  successMsg.value = '';
  busy.value = true;
  try {
    const res = await apiRequest<{ order: OrderDetail }>(`/p2p/orders/${orderId}/deposit-hash`, {
      method: 'POST',
      body: { tx_hash: txHash.value },
    });
    order.value = res.order;
    successMsg.value = 'Transaction verified on VeryChain JSON-RPC.';
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Failed to verify deposit hash.';
  } finally {
    busy.value = false;
  }
}

async function markPaymentSent(): Promise<void> {
  errorMsg.value = '';
  successMsg.value = '';
  busy.value = true;
  try {
    const res = await apiRequest<{ order: OrderDetail }>(`/p2p/orders/${orderId}/payment-sent`, {
      method: 'POST',
      body: { payment_reference: paymentRef.value, notes: paymentNotes.value || undefined },
    });
    order.value = res.order;
    successMsg.value = 'NGN payment proof submitted for seller verification.';
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Unable to mark payment sent.';
  } finally {
    busy.value = false;
  }
}

async function confirmRelease(): Promise<void> {
  errorMsg.value = '';
  successMsg.value = '';
  busy.value = true;
  try {
    const res = await apiRequest<{ order: OrderDetail }>(`/p2p/orders/${orderId}/confirm-release`, {
      method: 'POST',
      idempotencyKey: newIdempotencyKey('rel'),
    });
    order.value = res.order;
    successMsg.value = 'Escrow release confirmed and queued for settlement.';
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Release confirmation failed.';
  } finally {
    busy.value = false;
  }
}

async function cancelOrder(): Promise<void> {
  errorMsg.value = '';
  busy.value = true;
  try {
    const res = await apiRequest<{ order: OrderDetail }>(`/p2p/orders/${orderId}/cancel`, { method: 'POST' });
    order.value = res.order;
    successMsg.value = 'Order cancelled.';
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Unable to cancel order.';
  } finally {
    busy.value = false;
  }
}

async function sendMessage(): Promise<void> {
  if (!chatInput.value.trim()) return;
  try {
    await apiRequest(`/p2p/orders/${orderId}/messages`, {
      method: 'POST',
      body: { body: chatInput.value },
    });
    chatInput.value = '';
    await loadOrder();
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Failed to send message.';
  }
}

async function openDispute(): Promise<void> {
  errorMsg.value = '';
  busy.value = true;
  try {
    await apiRequest(`/p2p/orders/${orderId}/disputes`, {
      method: 'POST',
      body: { reason_code: disputeReason.value, description: disputeDesc.value },
    });
    successMsg.value = 'Dispute opened and routed to compliance/dispute officers.';
    await loadOrder();
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Unable to open dispute.';
  } finally {
    busy.value = false;
  }
}

function copyRef(text: string): void {
  void navigator.clipboard?.writeText(text);
  successMsg.value = `Copied ${text}`;
}

onMounted(async () => {
  await loadOrder();
  pollTimer = window.setInterval(() => {
    const s = order.value?.status;
    if (s && ['completed', 'cancelled', 'refunded', 'expired'].includes(s)) return;
    void loadOrder();
  }, 10000);
});

onUnmounted(() => {
  if (pollTimer !== null) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
});
</script>

<template>
  <div class="stack">
    <div v-if="errorMsg" class="alert alert-error">{{ errorMsg }}</div>
    <div v-if="successMsg" class="alert alert-success">{{ successMsg }}</div>

    <section v-if="order" class="glass-card stack">
      <div class="row-between">
        <div>
          <div style="display: flex; align-items: center; gap: 0.4rem;">
            <span class="mono small muted">{{ order.reference }}</span>
            <button type="button" class="btn btn-secondary btn-sm" style="padding: 0.15rem 0.4rem;" @click="copyRef(order.reference)">
              <Copy :size="12" />
            </button>
          </div>
          <h1 class="section-title" style="margin: 0.2rem 0 0;">
            {{ formatWeiToVery(order.base_very_amount_wei) }} VERY ↔ {{ formatKoboToNgn(order.fiat_amount_kobo) }}
          </h1>
        </div>
        <div style="display: flex; gap: 0.5rem; align-items: center;">
          <span class="pill pill-cyan">{{ order.status }}</span>
          <button type="button" class="btn btn-secondary btn-sm" @click="loadOrder">
            <RefreshCw :size="13" /> Refresh
          </button>
        </div>
      </div>

      <div class="grid-3 small">
        <div class="box">
          <div class="muted">Role</div>
          <strong>{{ auth.user?.id === order.very_seller_id ? 'VERY Seller (Deposits VERY)' : 'VERY Buyer (Pays NGN)' }}</strong>
        </div>
        <div class="box">
          <div class="muted">Locked Buyer Destination</div>
          <div class="mono" style="word-break: break-all;">{{ order.buyer_destination_address }}</div>
        </div>
        <div class="box">
          <div class="muted">Expected Shared Escrow Deposit</div>
          <div class="mono">{{ order.expected_deposit_wei }} wei</div>
        </div>
      </div>

      <!-- Escrow Deposit Instructions (Seller) -->
      <div
        v-if="auth.user?.id === order.very_seller_id && ['awaiting_very_deposit', 'deposit_submitted', 'awaiting_chain_confirmation'].includes(order.status)"
        class="box stack"
      >
        <h3 style="margin: 0;">Send Exact VERY Deposit to Shared Escrow</h3>
        <div class="small muted">
          Send <strong class="mono">{{ order.expected_deposit_wei }} wei</strong> from your linked wallet
          <span class="mono">{{ order.seller_linked_address }}</span> to <strong class="mono">{{ order.escrow_address }}</strong>
          before {{ formatIsoDate(order.deposit_deadline_at) }}.
        </div>
        <form class="phone-form" @submit.prevent="submitDepositHash">
          <input v-model="txHash" class="input mono" placeholder="0x... 66-character VeryChain tx hash" required />
          <button type="submit" class="btn btn-primary btn-sm" :disabled="busy">Verify on RPC</button>
        </form>
        <button v-if="order.status === 'awaiting_very_deposit'" type="button" class="btn btn-danger btn-sm" @click="cancelOrder">
          Cancel Before Deposit
        </button>
      </div>

      <!-- NGN Payout Instructions (Unlocked ONLY after RPC escrow verification!) -->
      <div v-if="order.ngn_payout_instructions" class="box stack">
        <h3 style="margin: 0; display: flex; align-items: center; gap: 0.45rem;">
          <ShieldCheck :size="16" color="#34d399" /> Verified NGN Bank Transfer Instructions
        </h3>
        <div class="grid-3 small">
          <div><span class="muted">Bank:</span> <strong>{{ order.ngn_payout_instructions.bank_name }}</strong></div>
          <div><span class="muted">NUBAN:</span> <strong class="mono">{{ order.ngn_payout_instructions.account_number }}</strong></div>
          <div><span class="muted">Account Name:</span> <strong>{{ order.ngn_payout_instructions.account_name }}</strong></div>
        </div>
        <div v-if="order.payment_deadline_at" class="small muted">
          NGN payment deadline: <strong class="mono">{{ formatIsoDate(order.payment_deadline_at) }}</strong>
        </div>

        <form
          v-if="auth.user?.id === order.very_buyer_id && ['escrow_funded', 'awaiting_settlement_payment'].includes(order.status)"
          class="grid-3"
          @submit.prevent="markPaymentSent"
        >
          <input v-model="paymentRef" class="input mono" placeholder="NIP / Bank Transfer Reference" required />
          <input v-model="paymentNotes" class="input" placeholder="Transfer note (optional)" />
          <button type="submit" class="btn btn-primary btn-sm" :disabled="busy">Mark NGN Sent</button>
        </form>

        <div v-if="auth.user?.id === order.very_seller_id && ['payment_marked_sent', 'payment_under_verification'].includes(order.status)">
          <button type="button" class="btn btn-primary" :disabled="busy" @click="confirmRelease">
            Confirm NGN Settlement &amp; Release Escrow
          </button>
        </div>
      </div>

      <div v-else class="alert alert-warning small">
        NGN bank details stay locked until VERY escrow reaches 12 VeryChain confirmations.
      </div>

      <div v-if="order.escrow_deposit || order.escrow_release" class="box small stack" style="gap: 0.35rem;">
        <div v-if="order.escrow_deposit">
          Escrow Deposit: <span class="mono">{{ order.escrow_deposit.tx_hash ?? 'Pending' }}</span>
          • Confirmations: <strong class="mono">{{ order.escrow_deposit.confirmations ?? 0 }}</strong>
          • Status: <span class="pill pill-emerald">{{ order.escrow_deposit.status ?? 'detected' }}</span>
        </div>
        <div v-if="order.escrow_release">
          Escrow Release: <span class="mono">{{ order.escrow_release.tx_hash ?? 'Queued for worker broadcast' }}</span>
          • Status: <span class="pill pill-cyan">{{ order.escrow_release.status ?? 'queued' }}</span>
        </div>
      </div>
    </section>

    <div class="grid-2">
      <!-- Order Chat -->
      <section class="glass-card stack">
        <h2 class="section-title">Order Communication</h2>
        <div class="chat-list">
          <div v-for="m in messages" :key="m.id" class="chat-msg">
            <div class="small muted">User #{{ m.sender_id }} • {{ formatIsoDate(m.created_at) }}</div>
            <div>{{ m.body }}</div>
          </div>
          <div v-if="messages.length === 0" class="small muted">No messages yet.</div>
        </div>
        <form class="phone-form" @submit.prevent="sendMessage">
          <input v-model="chatInput" class="input" placeholder="Write a message to counterparty..." />
          <button type="submit" class="btn btn-secondary btn-sm"><Send :size="14" /></button>
        </form>
      </section>

      <!-- Open Dispute -->
      <section class="glass-card stack">
        <h2 class="section-title" style="display: flex; align-items: center; gap: 0.45rem;">
          <ShieldAlert :size="17" color="#fbbf24" /> Open Trade Dispute
        </h2>
        <form class="stack" @submit.prevent="openDispute">
          <select v-model="disputeReason" class="select">
            <option value="fiat_not_received">NGN Payment Not Received</option>
            <option value="wrong_amount">Wrong NGN Amount Sent</option>
            <option value="third_party_payment">Third-Party Bank Account Used</option>
            <option value="other">Other</option>
          </select>
          <textarea v-model="disputeDesc" class="textarea" rows="3" placeholder="Describe the issue clearly (min 10 chars)" required />
          <button type="submit" class="btn btn-amber btn-sm" :disabled="busy">Escalate to Dispute Officer</button>
        </form>
      </section>
    </div>
  </div>
</template>

<style scoped>
.box {
  padding: 0.85rem;
  border-radius: 14px;
  border: 1px solid var(--border-subtle);
  background: rgba(7, 11, 18, 0.72);
}

.phone-form {
  display: flex;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.phone-form > .input {
  flex: 1 1 200px;
  min-width: 0;
}

@media (max-width: 520px) {
  .phone-form > .btn {
    width: 100%;
  }
}

.chat-list {
  max-height: 240px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.chat-msg {
  padding: 0.6rem 0.75rem;
  border-radius: 12px;
  background: rgba(17, 26, 39, 0.75);
  border: 1px solid var(--border-subtle);
}
</style>
