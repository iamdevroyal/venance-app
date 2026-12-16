<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { RefreshCw, ShieldCheck, Trash2, Wallet, Landmark } from '@lucide/vue';
import { ApiError, apiRequest } from '@/lib/api';
import { formatIsoDate, formatWeiSummary } from '@/lib/formatters';
import { useAuthStore } from '@/stores/auth';

interface WalletRecord {
  id: number;
  network?: string;
  chain_id?: number;
  address: string;
  label: string | null;
  is_primary: boolean;
  is_read_only?: boolean;
  balance_wei: string;
  balance_very: string;
  block_number: number | null;
  is_stale: boolean;
  status_note: string | null;
  last_synced_at: string | null;
  cooling_off_until: string | null;
  balance_semantics_notice?: string;
}

interface PayoutAccount {
  id: number;
  bank_code: string;
  bank_name: string;
  account_number: string;
  account_name: string;
  verified_account_name?: string | null;
  kyc_name_matched: boolean;
  is_verified: boolean;
}

interface NigerianBank {
  code: string;
  name: string;
  slug?: string | null;
  type?: string | null;
}

const auth = useAuthStore();

const wallets = ref<WalletRecord[]>([]);
const payoutAccounts = ref<PayoutAccount[]>([]);
const nigerianBanks = ref<NigerianBank[]>([]);
const bankSource = ref<'paystack' | 'fallback' | 'loading'>('loading');
const bankSearch = ref('');
const pollIntervalSeconds = ref(30);
const changeCooldownHours = ref(4);
const relinkCoolingOffUntil = ref<string | null>(null);
const confirmRemoveId = ref<number | null>(null);
let pollTimer: number | null = null;

const newWalletAddress = ref('');
const newWalletLabel = ref('');
const selectedBankCode = ref('custom');
const bankCode = ref('');
const bankName = ref('');
const accountNumber = ref('');
const accountName = ref('');
const resolvingAccount = ref(false);
const resolvedAccountSource = ref<'paystack' | 'manual' | 'unavailable' | null>(null);
const resolvedKycMatch = ref<boolean | null>(null);
const resolveHint = ref('');
const resolveError = ref('');
let resolveSeq = 0;

const kycTier = ref<1 | 2 | 3>(2);
const idType = ref<'bvn' | 'nin'>('bvn');
const idNumber = ref('');
const dob = ref('');

const busy = ref(false);
const pageLoading = ref(true);
const refreshingWalletId = ref<number | null>(null);
const errorMsg = ref('');
const successMsg = ref('');

const filteredBanks = computed(() => {
  const q = bankSearch.value.trim().toLowerCase();
  if (!q) return nigerianBanks.value;
  return nigerianBanks.value.filter(
    (b) => b.name.toLowerCase().includes(q) || b.code.toLowerCase().includes(q),
  );
});

watch(filteredBanks, (list) => {
  if (selectedBankCode.value === 'custom' || list.length === 0) return;
  const stillVisible = list.some((b) => b.code === selectedBankCode.value);
  if (!stillVisible) {
    const first = list[0];
    if (first) {
      selectedBankCode.value = first.code;
      bankCode.value = first.code;
      bankName.value = first.name;
    }
  }
});

function onBankSelectChange(): void {
  if (selectedBankCode.value === 'custom') {
    bankCode.value = '';
    bankName.value = '';
    return;
  }
  const match = nigerianBanks.value.find((b) => b.code === selectedBankCode.value);
  if (match) {
    bankCode.value = match.code;
    bankName.value = match.name;
  }
}

function isCoolingOff(iso: string | null): boolean {
  if (!iso) return false;
  return Date.parse(iso) > Date.now();
}

function startWalletPolling(seconds: number): void {
  if (pollTimer !== null) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
  const intervalMs = Math.max(10, seconds) * 1000;
  pollTimer = window.setInterval(() => {
    void loadWalletsOnly();
  }, intervalMs);
}

async function loadWalletsOnly(): Promise<void> {
  try {
    const wRes = await apiRequest<{
      wallets: WalletRecord[];
      poll_interval_seconds?: number;
      change_cooldown_hours?: number;
      relink_cooling_off_until?: string | null;
    }>('/wallets');
    wallets.value = wRes.wallets ?? [];
    relinkCoolingOffUntil.value = wRes.relink_cooling_off_until ?? null;
    if (typeof wRes.change_cooldown_hours === 'number') {
      changeCooldownHours.value = wRes.change_cooldown_hours;
    }
    if (typeof wRes.poll_interval_seconds === 'number' && wRes.poll_interval_seconds !== pollIntervalSeconds.value) {
      pollIntervalSeconds.value = wRes.poll_interval_seconds;
      startWalletPolling(wRes.poll_interval_seconds);
    }
  } catch {
    // Preserve UI state on background poll errors
  }
}

async function loadAll(): Promise<void> {
  try {
    const [wRes, pRes, bRes] = await Promise.all([
      apiRequest<{
        wallets: WalletRecord[];
        poll_interval_seconds?: number;
        change_cooldown_hours?: number;
        relink_cooling_off_until?: string | null;
      }>('/wallets'),
      apiRequest<{ payout_accounts: PayoutAccount[] }>('/payout-accounts'),
      apiRequest<{ banks: NigerianBank[]; source?: string }>('/payout-accounts/banks').catch(() => ({
        banks: [] as NigerianBank[],
        source: 'fallback',
      })),
      auth.fetchKyc(),
    ]);
    wallets.value = wRes.wallets ?? [];
    relinkCoolingOffUntil.value = wRes.relink_cooling_off_until ?? null;
    if (typeof wRes.change_cooldown_hours === 'number') {
      changeCooldownHours.value = wRes.change_cooldown_hours;
    }
    payoutAccounts.value = pRes.payout_accounts ?? [];
    nigerianBanks.value = bRes.banks ?? [];
    bankSource.value = bRes.source === 'paystack' ? 'paystack' : 'fallback';

    if (nigerianBanks.value.length > 0 && selectedBankCode.value === 'custom' && !bankCode.value) {
      const preferred = nigerianBanks.value.find((b) => b.code === '058') ?? nigerianBanks.value[0];
      if (preferred) {
        selectedBankCode.value = preferred.code;
        bankCode.value = preferred.code;
        bankName.value = preferred.name;
      }
    }

    if (typeof wRes.poll_interval_seconds === 'number') {
      pollIntervalSeconds.value = wRes.poll_interval_seconds;
    }
    startWalletPolling(pollIntervalSeconds.value);
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Unable to load wallet and KYC records.';
  } finally {
    pageLoading.value = false;
  }
}

async function bindWallet(): Promise<void> {
  errorMsg.value = '';
  successMsg.value = '';
  busy.value = true;
  try {
    const label = newWalletLabel.value.trim();
    await apiRequest<{ wallet: WalletRecord }>('/wallets', {
      method: 'POST',
      body: {
        address: newWalletAddress.value.trim(),
        ...(label ? { label } : {}),
      },
    });
    newWalletAddress.value = '';
    newWalletLabel.value = '';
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
  refreshingWalletId.value = id;
  try {
    const res = await apiRequest<{ wallet: WalletRecord }>(`/wallets/${id}/refresh`, { method: 'POST' });
    wallets.value = wallets.value.map((w) => (w.id === id ? res.wallet : w));
    successMsg.value = res.wallet.is_stale
      ? 'Sync queued/degraded — showing latest verified balance snapshot.'
      : 'VeryChain wallet balance synced from Chain 4613.';
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Balance sync failed.';
  } finally {
    refreshingWalletId.value = null;
  }
}

async function removeWallet(id: number): Promise<void> {
  errorMsg.value = '';
  successMsg.value = '';
  busy.value = true;
  try {
    await apiRequest(`/wallets/${id}`, { method: 'DELETE' });
    confirmRemoveId.value = null;
    await loadAll();
    successMsg.value = `Linked wallet disconnected. Security cooling-off is active for ${changeCooldownHours.value} hours before another wallet can be linked.`;
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Unable to disconnect wallet.';
  } finally {
    busy.value = false;
  }
}

watch([accountNumber, bankCode], ([nextNum, nextCode]) => {
  const digits = nextNum.replace(/\D/g, '').slice(0, 10);
  if (digits !== nextNum) {
    accountNumber.value = digits;
    return;
  }

  resolveError.value = '';
  resolveHint.value = '';
  resolvedKycMatch.value = null;

  if (digits.length < 10 || !nextCode.trim()) {
    if (resolvedAccountSource.value === 'paystack') {
      accountName.value = '';
    }
    resolvedAccountSource.value = null;
    return;
  }

  void resolveBankAccount(nextCode.trim(), digits);
});

async function resolveBankAccount(code: string, number: string): Promise<void> {
  const seq = ++resolveSeq;
  resolvingAccount.value = true;
  resolveError.value = '';
  resolveHint.value = '';

  try {
    const res = await apiRequest<{
      resolved: boolean;
      account_name: string | null;
      kyc_name_matched: boolean | null;
      source: 'paystack' | 'manual' | 'unavailable';
      message: string | null;
    }>(`/payout-accounts/resolve?bank_code=${encodeURIComponent(code)}&account_number=${encodeURIComponent(number)}`);

    if (seq !== resolveSeq) return;

    resolvedAccountSource.value = res.source;
    resolvedKycMatch.value = res.kyc_name_matched;

    if (res.resolved && res.account_name) {
      accountName.value = res.account_name;
      resolveHint.value = 'Verified via Paystack';
    } else {
      resolveHint.value = res.message ?? 'Enter your legal account name matching your KYC profile.';
    }
  } catch (err) {
    if (seq !== resolveSeq) return;
    resolvedAccountSource.value = null;
    resolvedKycMatch.value = null;
    resolveError.value = err instanceof ApiError ? err.firstDetail() : 'Could not verify bank account number.';
  } finally {
    if (seq === resolveSeq) {
      resolvingAccount.value = false;
    }
  }
}

async function addPayoutAccount(): Promise<void> {
  errorMsg.value = '';
  successMsg.value = '';
  busy.value = true;
  try {
    const declaredName = accountName.value.trim();
    const res = await apiRequest<{ payout_account: PayoutAccount }>('/payout-accounts', {
      method: 'POST',
      body: {
        bank_code: bankCode.value.trim(),
        bank_name: bankName.value.trim(),
        account_number: accountNumber.value.trim(),
        ...(declaredName ? { account_name: declaredName } : {}),
      },
    });
    accountNumber.value = '';
    accountName.value = '';
    successMsg.value = res.payout_account.kyc_name_matched
      ? 'Nigerian NGN payout bank account verified & KYC name-matched.'
      : 'Bank account saved (flagged for KYC name review before P2P release).';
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
      id_number: idNumber.value.trim(),
      date_of_birth: dob.value || undefined,
    });
    await auth.fetchMe();
    idNumber.value = '';
    successMsg.value = 'KYC verification case submitted for compliance review.';
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'KYC submission failed.';
  } finally {
    busy.value = false;
  }
}

onMounted(loadAll);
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

    <!-- Linked Public Wallet Section -->
    <section class="glass-card stack">
      <div class="row-between">
        <div>
          <h2 class="section-title" style="display: flex; align-items: center; gap: 0.45rem;">
            <Wallet :size="18" color="#34d399" /> VeryChain Wallets
          </h2>
          <p class="small muted" style="margin: 0;">
            Read-only balance tracking • Syncs every {{ pollIntervalSeconds }}s
          </p>
        </div>
        <span class="pill pill-cyan">{{ changeCooldownHours }}h security cooldown</span>
      </div>

      <div v-if="pageLoading" class="stack">
        <div class="skeleton" style="height: 76px; width: 100%;" />
      </div>
      <template v-else>
        <div v-if="isCoolingOff(relinkCoolingOffUntil)" class="alert alert-warning small">
          <strong>Cooling-Off Active:</strong> Linking a new wallet unlocks at
          <strong class="mono">{{ formatIsoDate(relinkCoolingOffUntil) }}</strong>.
        </div>
        <div v-else class="small muted">
          Disconnecting a wallet triggers a <strong>{{ changeCooldownHours }}-hour cooling-off period</strong> before linking another.
        </div>

        <div v-if="wallets.length > 0" class="stack">
        <div v-for="w in wallets" :key="w.id" class="wallet-row stack" style="gap: 0.45rem;">
          <div class="row-between" style="flex-wrap: wrap; gap: 0.75rem;">
            <div>
              <div style="display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
                <span class="mono" style="font-weight: 600;">{{ w.address }}</span>
                <span v-if="w.label" class="pill pill-cyan">{{ w.label }}</span>
                <span v-if="w.is_stale" class="pill pill-amber">Stale Snapshot</span>
                <span v-if="isCoolingOff(w.cooling_off_until)" class="pill pill-amber">
                  Cooldown until {{ formatIsoDate(w.cooling_off_until) }}
                </span>
              </div>
              <div class="small muted">
                Balance:
                <strong class="mono" :title="`${w.balance_very || w.balance_wei} VERY`">
                  {{ formatWeiSummary(w.balance_wei ?? '0') }} VERY
                </strong>
                • Block: <span class="mono">{{ w.block_number ?? '—' }}</span>
                • Synced: {{ formatIsoDate(w.last_synced_at) }}
              </div>
              <div v-if="w.status_note" class="small" style="color: #fbbf24;">{{ w.status_note }}</div>
            </div>
            <div style="display: flex; gap: 0.5rem;">
              <button
                type="button"
                class="btn btn-secondary btn-sm"
                :disabled="refreshingWalletId === w.id || busy"
                @click="refreshWallet(w.id)"
              >
                <RefreshCw :size="13" /> {{ refreshingWalletId === w.id ? 'Syncing...' : 'Sync' }}
              </button>
              <button
                v-if="confirmRemoveId !== w.id"
                type="button"
                class="btn btn-danger btn-sm"
                :disabled="busy"
                @click="confirmRemoveId = w.id"
              >
                <Trash2 :size="13" /> Disconnect
              </button>
              <template v-else>
                <button type="button" class="btn btn-danger btn-sm" :disabled="busy" @click="removeWallet(w.id)">
                  Confirm ({{ changeCooldownHours }}h Lock)
                </button>
                <button type="button" class="btn btn-secondary btn-sm" :disabled="busy" @click="confirmRemoveId = null">
                  Cancel
                </button>
              </template>
            </div>
          </div>
          <div v-if="confirmRemoveId === w.id" class="alert alert-warning small" style="padding: 0.55rem 0.75rem;">
            Warning: Disconnecting this wallet starts a <strong>{{ changeCooldownHours }}-hour cooling-off window</strong> before you can add another wallet.
          </div>
          <div v-if="w.balance_semantics_notice" class="small muted" style="font-size: 0.75rem;">
            {{ w.balance_semantics_notice }}
          </div>
        </div>
      </div>

      <form class="wallet-bind-form" @submit.prevent="bindWallet">
        <input
          v-model="newWalletAddress"
          class="input mono"
          placeholder="0x... public VeryChain wallet address (42 characters)"
          required
        />
        <input
          v-model="newWalletLabel"
          class="input"
          maxlength="64"
          placeholder="Wallet label (optional, e.g. Primary Cold)"
        />
        <button type="submit" class="btn btn-primary btn-sm" :disabled="busy || isCoolingOff(relinkCoolingOffUntil)">
          Link Wallet
        </button>
      </form>
      </template>
    </section>

    <div class="grid-2">
      <!-- Verified Nigerian Payout Bank Accounts -->
      <section class="glass-card stack">
        <h2 class="section-title" style="display: flex; align-items: center; gap: 0.45rem;">
          <Landmark :size="18" color="#22d3ee" /> NGN Payout Accounts
        </h2>
        <p class="small muted" style="margin: 0;">
          Account name must match your KYC profile.
        </p>

        <div v-if="pageLoading" class="skeleton" style="height: 58px; width: 100%;" />
        <template v-else>
          <div v-for="acc in payoutAccounts" :key="acc.id" class="wallet-row row-between">
          <div>
            <strong>{{ acc.bank_name }}</strong> (<span class="mono">{{ acc.bank_code }}</span>) • <span class="mono">{{ acc.account_number }}</span>
            <div class="small muted">{{ acc.verified_account_name || acc.account_name }}</div>
          </div>
          <div style="display: flex; gap: 0.35rem; flex-wrap: wrap;">
            <span class="pill" :class="acc.is_verified ? 'pill-cyan' : 'pill-amber'">
              {{ acc.is_verified ? 'Verified' : 'Pending' }}
            </span>
            <span class="pill" :class="acc.kyc_name_matched ? 'pill-emerald' : 'pill-rose'">
              {{ acc.kyc_name_matched ? 'KYC Matched' : 'Mismatch' }}
            </span>
          </div>
        </div>

        <form class="stack" @submit.prevent="addPayoutAccount">
          <div class="field">
            <div class="row-between">
              <label for="bank-select">Nigerian Bank</label>
              <span class="small muted" style="font-size: 0.72rem;">
                {{
                  bankSource === 'loading'
                    ? 'Loading Paystack directory...'
                    : bankSource === 'paystack'
                      ? `${nigerianBanks.length} live Paystack banks`
                      : `${nigerianBanks.length} Nigerian banks`
                }}
              </span>
            </div>
            <input
              v-model="bankSearch"
              class="input"
              placeholder="Search Nigerian bank (e.g. GTBank, Kuda, Zenith, OPay)"
              style="margin-bottom: 0.35rem;"
            />
            <select id="bank-select" v-model="selectedBankCode" class="select" @change="onBankSelectChange">
              <option v-for="bank in filteredBanks" :key="bank.code" :value="bank.code">
                {{ bank.name }} ({{ bank.code }})
              </option>
              <option value="custom">Custom Bank Code...</option>
            </select>
          </div>
          <div class="grid-2">
            <div class="field">
              <label>Bank Code (CBN)</label>
              <input v-model="bankCode" class="input mono" placeholder="058" required />
            </div>
            <div class="field">
              <label>Bank Name</label>
              <input v-model="bankName" class="input" placeholder="Guaranty Trust Bank" required />
            </div>
          </div>
          <div class="grid-2">
            <div class="field">
              <label>10-Digit NUBAN</label>
              <div style="display: flex; gap: 0.4rem;">
                <input v-model="accountNumber" class="input mono" inputmode="numeric" maxlength="10" placeholder="0123456789" required />
                <button
                  type="button"
                  class="btn btn-secondary btn-sm"
                  :disabled="resolvingAccount || accountNumber.length !== 10 || !bankCode.trim()"
                  @click="resolveBankAccount(bankCode.trim(), accountNumber)"
                >
                  {{ resolvingAccount ? '...' : 'Verify' }}
                </button>
              </div>
            </div>
            <div class="field">
              <div class="row-between">
                <label>Account Name</label>
                <span v-if="resolvingAccount" class="small muted" style="font-size: 0.72rem;">Looking up...</span>
                <span v-else-if="resolvedAccountSource === 'paystack'" class="pill pill-emerald" style="font-size: 0.68rem;">
                  Paystack Verified
                </span>
              </div>
              <input
                v-model="accountName"
                class="input"
                placeholder="Auto-fills via Paystack"
                :readonly="resolvedAccountSource === 'paystack'"
              />
            </div>
          </div>
          <div v-if="resolveError" class="alert alert-error small" style="padding: 0.55rem 0.75rem;">
            {{ resolveError }}
          </div>
          <div
            v-else-if="resolvedKycMatch === false"
            class="alert alert-warning small"
            style="padding: 0.55rem 0.75rem;"
          >
            Account name does not match your Venance KYC profile name.
          </div>
          <div v-else-if="resolvedKycMatch === true" class="small" style="color: var(--accent-emerald-bright);">
            Matches your KYC profile name.
          </div>
          <div v-else-if="resolveHint" class="small muted">{{ resolveHint }}</div>
          <button type="submit" class="btn btn-secondary btn-sm" :disabled="busy || resolvingAccount || Boolean(resolveError)">
            Save Bank Account
          </button>
        </form>
        </template>
      </section>

      <!-- KYC Verification Tier 1-3 -->
      <section class="glass-card stack">
        <div class="row-between">
          <h2 class="section-title" style="display: flex; align-items: center; gap: 0.45rem;">
            <ShieldCheck :size="18" color="#34d399" /> KYC Verification
          </h2>
          <span class="pill pill-emerald">Tier {{ auth.user?.kyc_tier ?? 0 }}</span>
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
              <input v-model="idNumber" class="input mono" inputmode="numeric" maxlength="11" placeholder="12345678901" required />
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
          <div v-for="c in auth.kycCases" :key="c.id" class="wallet-row small stack" style="gap: 0.3rem;">
            <div class="row-between">
              <span>Tier {{ c.target_tier }} • {{ formatIsoDate(c.created_at) }}</span>
              <span class="pill" :class="c.status === 'approved' ? 'pill-emerald' : c.status === 'rejected' ? 'pill-rose' : 'pill-amber'">
                {{ c.status }}
              </span>
            </div>
            <div v-if="c.review_notes" class="muted">{{ c.review_notes }}</div>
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
  min-width: 0;
  overflow-wrap: anywhere;
}

.wallet-row .mono {
  overflow-wrap: anywhere;
  word-break: break-word;
}

.wallet-bind-form {
  display: grid;
  grid-template-columns: 1.5fr 1fr auto;
  gap: 0.5rem;
}

@media (max-width: 720px) {
  .wallet-bind-form {
    grid-template-columns: 1fr;
  }
}
</style>
