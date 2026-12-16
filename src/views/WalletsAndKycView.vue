<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { RefreshCw, ShieldCheck, Trash2, Wallet, Landmark } from '@lucide/vue';
import { ApiError, apiRequest } from '@/lib/api';
import { formatIsoDate, formatWeiToVery } from '@/lib/formatters';
import { useAuthStore } from '@/stores/auth';

interface WalletRecord {
  id: number;
  address: string;
  is_primary: boolean;
  balance_wei: string;
  balance_very: string;
  block_number: number | null;
  is_stale: boolean;
  last_synced_at: string | null;
}

interface PayoutAccount {
  id: number;
  bank_code: string;
  bank_name: string;
  account_number: string;
  account_name: string;
  kyc_name_matched: boolean;
  is_verified: boolean;
}

const auth = useAuthStore();

const wallets = ref<WalletRecord[]>([]);
const payoutAccounts = ref<PayoutAccount[]>([]);

const newWalletAddress = ref('');
const bankCode = ref('058');
const bankName = ref('GTBank');
const accountNumber = ref('');
const accountName = ref('');

const kycTier = ref<1 | 2 | 3>(2);
const idType = ref<'bvn' | 'nin'>('bvn');
const idNumber = ref('');
const dob = ref('');

const busy = ref(false);
const errorMsg = ref('');
const successMsg = ref('');

async function loadAll(): Promise<void> {
  try {
    const [wRes, pRes] = await Promise.all([
      apiRequest<{ wallets: WalletRecord[] }>('/wallets'),
      apiRequest<{ payout_accounts: PayoutAccount[] }>('/payout-accounts'),
      auth.fetchKyc(),
    ]);
    wallets.value = wRes.wallets ?? [];
    payoutAccounts.value = pRes.payout_accounts ?? [];
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Unable to load wallet and KYC records.';
  }
}

async function bindWallet(): Promise<void> {
  errorMsg.value = '';
  successMsg.value = '';
  busy.value = true;
  try {
    await apiRequest('/wallets', { method: 'POST', body: { address: newWalletAddress.value } });
    newWalletAddress.value = '';
    successMsg.value = 'Public VeryChain address linked (strictly read-only).';
    await loadAll();
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Unable to link wallet address.';
  } finally {
    busy.value = false;
  }
}

async function refreshWallet(id: number): Promise<void> {
  errorMsg.value = '';
  try {
    await apiRequest(`/wallets/${id}/refresh`, { method: 'POST' });
    await loadAll();
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Balance sync failed.';
  }
}

async function removeWallet(id: number): Promise<void> {
  errorMsg.value = '';
  try {
    await apiRequest(`/wallets/${id}`, { method: 'DELETE' });
    successMsg.value = 'Linked wallet disconnected.';
    await loadAll();
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Unable to disconnect wallet.';
  }
}

async function addPayoutAccount(): Promise<void> {
  errorMsg.value = '';
  successMsg.value = '';
  busy.value = true;
  try {
    await apiRequest('/payout-accounts', {
      method: 'POST',
      body: {
        bank_code: bankCode.value,
        bank_name: bankName.value,
        account_number: accountNumber.value,
        account_name: accountName.value,
      },
    });
    accountNumber.value = '';
    accountName.value = '';
    successMsg.value = 'Nigerian NGN payout bank account verified & saved.';
    await loadAll();
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Payout account verification failed.';
  } finally {
    busy.value = false;
  }
}

async function submitKycCase(): Promise<void> {
  errorMsg.value = '';
  successMsg.value = '';
  busy.value = true;
  try {
    await auth.submitKyc({
      target_tier: kycTier.value,
      id_type: idType.value,
      id_number: idNumber.value,
      date_of_birth: dob.value || undefined,
    });
    idNumber.value = '';
    successMsg.value = 'KYC verification case submitted for compliance review.';
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'KYC submission failed.';
  } finally {
    busy.value = false;
  }
}

onMounted(loadAll);
</script>

<template>
  <div class="stack">
    <div v-if="errorMsg" class="alert alert-error">{{ errorMsg }}</div>
    <div v-if="successMsg" class="alert alert-success">{{ successMsg }}</div>

    <!-- Linked Public Wallet Section -->
    <section class="glass-card stack">
      <div class="row-between">
        <div>
          <h2 class="section-title" style="display: flex; align-items: center; gap: 0.45rem;">
            <Wallet :size="18" color="#34d399" /> Read-Only VeryChain Wallets
          </h2>
          <p class="small muted" style="margin: 0;">
            Venance never requests private keys, seed phrases, or VeryWallet PINs. Linking binds tx.from verification &amp; balance display.
          </p>
        </div>
        <span class="pill pill-cyan">24h change cooldown</span>
      </div>

      <div v-if="wallets.length > 0" class="stack">
        <div v-for="w in wallets" :key="w.id" class="row-between wallet-row">
          <div>
            <div class="mono" style="font-weight: 600;">{{ w.address }}</div>
            <div class="small muted">
              Balance: <strong class="mono">{{ formatWeiToVery(w.balance_wei ?? '0') }} VERY</strong>
              • Block: <span class="mono">{{ w.block_number ?? '—' }}</span>
              • Synced: {{ formatIsoDate(w.last_synced_at) }}
            </div>
          </div>
          <div style="display: flex; gap: 0.5rem;">
            <button type="button" class="btn btn-secondary btn-sm" @click="refreshWallet(w.id)">
              <RefreshCw :size="13" /> Sync
            </button>
            <button type="button" class="btn btn-danger btn-sm" @click="removeWallet(w.id)">
              <Trash2 :size="13" /> Disconnect
            </button>
          </div>
        </div>
      </div>

      <form class="phone-form" @submit.prevent="bindWallet">
        <input
          v-model="newWalletAddress"
          class="input mono"
          placeholder="0x... public VeryChain wallet address (42 characters)"
          required
        />
        <button type="submit" class="btn btn-primary btn-sm" :disabled="busy">Link Wallet</button>
      </form>
    </section>

    <div class="grid-2">
      <!-- Verified Nigerian Payout Bank Accounts -->
      <section class="glass-card stack">
        <h2 class="section-title" style="display: flex; align-items: center; gap: 0.45rem;">
          <Landmark :size="18" color="#22d3ee" /> Verified NGN Payout Accounts
        </h2>
        <p class="small muted" style="margin: 0;">
          Account holder name must match your KYC profile name (direct P2P, Swap &amp; Loan payouts).
        </p>

        <div v-for="acc in payoutAccounts" :key="acc.id" class="wallet-row row-between">
          <div>
            <strong>{{ acc.bank_name }}</strong> • <span class="mono">{{ acc.account_number }}</span>
            <div class="small muted">{{ acc.account_name }}</div>
          </div>
          <span class="pill" :class="acc.kyc_name_matched ? 'pill-emerald' : 'pill-rose'">
            {{ acc.kyc_name_matched ? 'KYC Matched' : 'Mismatch' }}
          </span>
        </div>

        <form class="stack" @submit.prevent="addPayoutAccount">
          <div class="grid-2">
            <div class="field">
              <label>Bank Code (CBN)</label>
              <input v-model="bankCode" class="input mono" placeholder="058" required />
            </div>
            <div class="field">
              <label>Bank Name</label>
              <input v-model="bankName" class="input" placeholder="GTBank" required />
            </div>
          </div>
          <div class="grid-2">
            <div class="field">
              <label>10-Digit NUBAN</label>
              <input v-model="accountNumber" class="input mono" maxlength="10" placeholder="0123456789" required />
            </div>
            <div class="field">
              <label>Account Name</label>
              <input v-model="accountName" class="input" placeholder="Full legal name" required />
            </div>
          </div>
          <button type="submit" class="btn btn-secondary btn-sm" :disabled="busy">Verify &amp; Save Bank Account</button>
        </form>
      </section>

      <!-- KYC Verification Tier 1-3 -->
      <section class="glass-card stack">
        <div class="row-between">
          <h2 class="section-title" style="display: flex; align-items: center; gap: 0.45rem;">
            <ShieldCheck :size="18" color="#34d399" /> Nigerian KYC Verification
          </h2>
          <span class="pill pill-emerald">Current Tier {{ auth.user?.kyc_tier ?? 0 }}</span>
        </div>

        <form class="stack" @submit.prevent="submitKycCase">
          <div class="grid-2">
            <div class="field">
              <label>Target Tier</label>
              <select v-model.number="kycTier" class="select">
                <option :value="1">Tier 1 (Basic P2P / Swaps / Store)</option>
                <option :value="2">Tier 2 (Higher Limits + Earn/Loans)</option>
                <option :value="3">Tier 3 (Institutional Cap)</option>
              </select>
            </div>
            <div class="field">
              <label>ID Type</label>
              <select v-model="idType" class="select">
                <option value="bvn">BVN (11 digits)</option>
                <option value="nin">NIN (11 digits)</option>
              </select>
            </div>
          </div>
          <div class="grid-2">
            <div class="field">
              <label>11-Digit BVN / NIN</label>
              <input v-model="idNumber" class="input mono" maxlength="11" placeholder="12345678901" required />
            </div>
            <div class="field">
              <label>Date of Birth</label>
              <input v-model="dob" type="date" class="input" />
            </div>
          </div>
          <button type="submit" class="btn btn-primary btn-sm" :disabled="busy">Submit KYC Verification</button>
        </form>

        <div v-if="auth.kycCases.length > 0" class="stack" style="gap: 0.45rem;">
          <div class="small muted">Recent KYC Cases</div>
          <div v-for="c in auth.kycCases" :key="c.id" class="row-between wallet-row small">
            <span>Tier {{ c.target_tier }} • {{ formatIsoDate(c.created_at) }}</span>
            <span class="pill" :class="c.status === 'approved' ? 'pill-emerald' : c.status === 'rejected' ? 'pill-rose' : 'pill-amber'">
              {{ c.status }}
            </span>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.wallet-row {
  padding: 0.75rem;
  border-radius: 14px;
  border: 1px solid var(--border-subtle);
  background: rgba(7, 11, 18, 0.65);
}

.phone-form {
  display: flex;
  gap: 0.5rem;
}
</style>
