<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { RouterLink } from 'vue-router';
import { BookOpen, Calculator, Check, Copy, Landmark, ShieldAlert, X } from '@lucide/vue';
import { ApiError, apiRequest } from '@/lib/api';
import {
  formatExactVeryForCopy,
  formatIsoDate,
  formatKoboToNgn,
  formatWeiToVery,
  newIdempotencyKey,
  parseNgnToKobo,
  parseVeryToWei,
} from '@/lib/formatters';
import { useAuthStore } from '@/stores/auth';

interface LendingPoolItem {
  id: number;
  name: string;
  pool_wallet_address: string;
  product_terms_version: string;
  risk_disclosure_summary: string;
  utilization_bps: number;
  current_indicative_apr_bps: number;
  platform_fee_bps: number;
  min_deposit_wei: string;
  total_supplied_wei: string;
  capacity_wei: string;
  lockup_days: number;
}

interface EarnPositionItem {
  id: number;
  reference: string;
  expected_deposit_wei: string;
  principal_wei: string;
  accrued_yield_wei: string;
  withdrawn_wei: string;
  withdrawal_tx_hash: string | null;
  status: string;
  unlocks_at: string | null;
  pool: { name: string; pool_wallet_address: string };
}

interface LoanItem {
  id: number;
  reference: string;
  principal_ngn_kobo: number;
  fee_ngn_kobo: number;
  interest_accrued_ngn_kobo: number;
  repaid_ngn_kobo: number;
  interest_apr_bps: number;
  term_days: number;
  current_ltv_bps: number;
  margin_call_ltv_bps: number;
  liquidation_ltv_bps: number;
  status: string;
  disbursement_status?: string;
  disbursement_reference?: string | null;
  due_at?: string | null;
  collateral_position: {
    vault_address: string;
    expected_deposit_wei: string;
    locked_very_wei: string;
    released_very_wei: string;
    release_tx_hash?: string | null;
    status: string;
  };
}

interface LoanTerms {
  initial_ltv_bps: number;
  margin_call_ltv_bps: number;
  liquidation_ltv_bps: number;
  base_apr_bps: number;
  origination_fee_bps: number;
  liquidation_penalty_bps: number;
  cure_period_hours: number;
  min_loan_ngn_kobo?: number;
  max_loan_ngn_kobo?: number;
}

interface ValuationSummary {
  rate_kobo_per_very: number | null;
  source: 'market_24h' | 'admin_fallback' | 'global_oracle' | 'unavailable';
  trade_count: number;
  calculated_at: string | null;
}

const auth = useAuthStore();
const tab = ref<'earn' | 'loans'>('earn');
const showHowItWorks = ref(false);
const copiedKey = ref('');

const earnEnabled = ref(false);
const loansEnabled = ref(false);
const minKycTier = ref(1);
const loanTerms = ref<LoanTerms | null>(null);
const valuation = ref<ValuationSummary | null>(null);

const pools = ref<LendingPoolItem[]>([]);
const positions = ref<EarnPositionItem[]>([]);
const loans = ref<LoanItem[]>([]);
const payoutAccounts = ref<Array<{ id: number; bank_name: string; account_number: string }>>([]);

const supplyVery = ref('20');
const acceptEarnTerms = ref(false);
const supplyTxHashes = ref<Record<number, string>>({});

const collateralVery = ref('200');
const borrowNgn = ref('10000');
const loanTermDays = ref(30);
const loanPayoutId = ref<number | undefined>(undefined);
const acceptLoanTerms = ref(false);
const collateralTxHashes = ref<Record<number, string>>({});
const repayAmountNgn = ref('5000');
const repayPaymentRef = ref('');

const busy = ref(false);
const pageLoading = ref(true);
const errorMsg = ref('');
const successMsg = ref('');

const userKycEligible = computed(() => (auth.user?.kyc_tier ?? 0) >= minKycTier.value);

const calcSummary = computed(() => {
  const rate = valuation.value?.rate_kobo_per_very ?? 0;
  const colNum = Number(collateralVery.value || '0');
  const borrowNum = Number(borrowNgn.value || '0');
  const terms = loanTerms.value;
  if (!terms || rate <= 0 || !Number.isFinite(colNum) || colNum <= 0) {
    return null;
  }

  const collateralValueKobo = Math.floor(colNum * rate);
  const maxBorrowKobo = Math.floor((collateralValueKobo * terms.initial_ltv_bps) / 10_000);
  const reqKobo = Number.isFinite(borrowNum) && borrowNum > 0 ? Math.round(borrowNum * 100) : 0;
  const feeKobo = Math.floor((reqKobo * terms.origination_fee_bps) / 10_000);
  const netToBankKobo = Math.max(0, reqKobo - feeKobo);
  const estInterestKobo = Math.floor(((reqKobo * terms.base_apr_bps) / 10_000) * (loanTermDays.value / 365));
  const totalRepayKobo = reqKobo + estInterestKobo;

  return {
    collateralValueKobo,
    maxBorrowKobo,
    feeKobo,
    netToBankKobo,
    estInterestKobo,
    totalRepayKobo,
    exceedsMax: reqKobo > maxBorrowKobo,
  };
});

function copyValue(key: string, val: string): void {
  void navigator.clipboard?.writeText(val);
  copiedKey.value = key;
  window.setTimeout(() => {
    if (copiedKey.value === key) copiedKey.value = '';
  }, 1800);
}

function earnStatusLabel(status: string): string {
  switch (status) {
    case 'awaiting_deposit':
      return 'Awaiting VERY Deposit';
    case 'active':
      return 'Active & Earning';
    case 'withdrawal_queued':
      return 'Queued for Liquidity';
    case 'payout_pending':
      return 'Awaiting VERY Payout';
    case 'withdrawn':
      return 'Withdrawn to Wallet';
    case 'cancelled':
      return 'Expired / Cancelled';
    default:
      return status;
  }
}

function loanDisbursementLabel(status?: string): string {
  if (status === 'paid') return 'NGN Sent to Bank';
  if (status === 'awaiting_manual_disbursement') return 'Awaiting NGN Bank Transfer';
  return 'Awaiting Collateral';
}

function collateralStatusLabel(status: string): string {
  switch (status) {
    case 'awaiting_deposit':
      return 'Awaiting VERY Deposit';
    case 'locked':
      return 'Safely Locked in Vault';
    case 'payout_pending':
      return 'Awaiting VERY Return';
    case 'released':
      return 'Returned to Wallet';
    case 'liquidated':
      return 'Liquidated';
    default:
      return status;
  }
}

async function loadAll(): Promise<void> {
  try {
    const pRes = await apiRequest<{
      earn_enabled: boolean;
      loans_enabled: boolean;
      min_kyc_tier?: number;
      loan_terms?: LoanTerms;
      valuation?: ValuationSummary;
      pools: LendingPoolItem[];
    }>('/earn/pools', { auth: false });

    earnEnabled.value = pRes.earn_enabled;
    loansEnabled.value = pRes.loans_enabled;
    if (typeof pRes.min_kyc_tier === 'number') minKycTier.value = pRes.min_kyc_tier;
    if (pRes.loan_terms) loanTerms.value = pRes.loan_terms;
    valuation.value = pRes.valuation ?? null;
    pools.value = pRes.pools ?? [];

    if (auth.isAuthenticated) {
      const [posRes, loanRes, accRes] = await Promise.all([
        apiRequest<{ data: EarnPositionItem[] }>('/earn/positions'),
        apiRequest<{ data: LoanItem[] }>('/loans'),
        apiRequest<{ payout_accounts: Array<{ id: number; bank_name: string; account_number: string }> }>('/payout-accounts'),
      ]);
      positions.value = posRes.data ?? [];
      loans.value = loanRes.data ?? [];
      payoutAccounts.value = accRes.payout_accounts ?? [];
      if (payoutAccounts.value[0] && !loanPayoutId.value) {
        loanPayoutId.value = payoutAccounts.value[0].id;
      }
    }
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Unable to fetch Earn & Loans state.';
  } finally {
    pageLoading.value = false;
  }
}

async function initiateSupply(pool: LendingPoolItem): Promise<void> {
  errorMsg.value = '';
  successMsg.value = '';
  busy.value = true;
  try {
    await apiRequest('/earn/positions', {
      method: 'POST',
      body: {
        pool_id: pool.id,
        amount_wei: parseVeryToWei(supplyVery.value),
        accept_terms: acceptEarnTerms.value,
        terms_version: pool.product_terms_version,
      },
    });
    successMsg.value = 'Deposit request created! Send the exact VERY amount shown below from your linked wallet.';
    await loadAll();
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Supply creation rejected.';
  } finally {
    busy.value = false;
  }
}

async function confirmSupplyTx(posId: number): Promise<void> {
  errorMsg.value = '';
  successMsg.value = '';
  busy.value = true;
  try {
    await apiRequest(`/earn/positions/${posId}/deposit-hash`, {
      method: 'POST',
      body: { tx_hash: (supplyTxHashes.value[posId] ?? '').trim() },
    });
    successMsg.value = 'Earn deposit confirmed on VeryChain! Daily yield will start accruing.';
    await loadAll();
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Deposit confirmation failed.';
  } finally {
    busy.value = false;
  }
}

async function withdrawPosition(posId: number): Promise<void> {
  errorMsg.value = '';
  successMsg.value = '';
  busy.value = true;
  try {
    await apiRequest(`/earn/positions/${posId}/withdraw`, {
      method: 'POST',
      idempotencyKey: newIdempotencyKey('ernwd'),
    });
    successMsg.value = 'Withdrawal requested. Your VERY principal and net interest are queued for payout.';
    await loadAll();
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Withdrawal failed.';
  } finally {
    busy.value = false;
  }
}

async function applyLoan(): Promise<void> {
  errorMsg.value = '';
  successMsg.value = '';
  busy.value = true;
  try {
    await apiRequest('/loans/apply', {
      method: 'POST',
      body: {
        collateral_very_wei: parseVeryToWei(collateralVery.value),
        principal_ngn_kobo: parseNgnToKobo(borrowNgn.value),
        payout_account_id: loanPayoutId.value,
        term_days: loanTermDays.value,
        accept_terms: acceptLoanTerms.value,
      },
    });
    successMsg.value = 'Loan application created! Send your VERY collateral to the vault address shown below.';
    await loadAll();
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Loan application rejected.';
  } finally {
    busy.value = false;
  }
}

async function confirmCollateralTx(loanId: number): Promise<void> {
  errorMsg.value = '';
  successMsg.value = '';
  busy.value = true;
  try {
    await apiRequest(`/loans/${loanId}/collateral-hash`, {
      method: 'POST',
      body: { tx_hash: (collateralTxHashes.value[loanId] ?? '').trim() },
    });
    successMsg.value = 'Collateral locked! Your NGN loan disbursement is now active.';
    await loadAll();
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Collateral confirmation failed.';
  } finally {
    busy.value = false;
  }
}

async function initRepayPaystack(loanId: number): Promise<void> {
  errorMsg.value = '';
  successMsg.value = '';
  busy.value = true;
  try {
    const res = await apiRequest<{ payment: { reference: string; authorization_url: string } }>(
      `/loans/${loanId}/repay/initialize`,
      {
        method: 'POST',
        body: { amount_ngn_kobo: parseNgnToKobo(repayAmountNgn.value) },
      },
    );
    repayPaymentRef.value = res.payment.reference;
    successMsg.value = `Paystack checkout ready (Ref: ${res.payment.reference}). Pay at ${res.payment.authorization_url}, then click Repay NGN.`;
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Repayment initialization failed.';
  } finally {
    busy.value = false;
  }
}

async function repayLoan(loanId: number): Promise<void> {
  errorMsg.value = '';
  successMsg.value = '';
  busy.value = true;
  try {
    await apiRequest(`/loans/${loanId}/repay`, {
      method: 'POST',
      idempotencyKey: newIdempotencyKey('lonrep'),
      body: {
        amount_ngn_kobo: parseNgnToKobo(repayAmountNgn.value),
        payment_reference: repayPaymentRef.value.trim() || undefined,
      },
    });
    repayPaymentRef.value = '';
    successMsg.value = 'Repayment recorded! When fully repaid, your VERY collateral will be queued for return.';
    await loadAll();
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Repayment failed.';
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

    <!-- Header -->
    <div class="glass-card row-between" style="flex-wrap: wrap; gap: 0.75rem;">
      <div>
        <h1 class="section-title" style="display: flex; align-items: center; gap: 0.45rem;">
          <Landmark :size="19" color="#fbbf24" /> Earn &amp; Borrow NGN
        </h1>
        <p class="small muted" style="margin: 0;">
          Grow your VERY coins or borrow Naira without selling • Requires KYC Tier {{ minKycTier }}+
        </p>
      </div>
      <div style="display: flex; gap: 0.5rem; align-items: center; flex-wrap: wrap;">
        <button type="button" class="btn btn-secondary btn-sm" @click="showHowItWorks = true">
          <BookOpen :size="14" /> How it works
        </button>
        <div class="tabs">
          <button type="button" class="tab-btn" :class="{ active: tab === 'earn' }" @click="tab = 'earn'">Earn Yield</button>
          <button type="button" class="tab-btn" :class="{ active: tab === 'loans' }" @click="tab = 'loans'">Borrow NGN</button>
        </div>
      </div>
    </div>

    <div
      v-if="auth.isAuthenticated && !pageLoading && !userKycEligible"
      class="alert alert-warning row-between"
      style="gap: 0.75rem;"
    >
      <span>You are currently KYC Tier {{ auth.user?.kyc_tier ?? 0 }}. Complete Tier {{ minKycTier }} KYC in your Profile to supply VERY or borrow NGN.</span>
      <RouterLink to="/profile" class="btn btn-secondary btn-sm">Verify KYC</RouterLink>
    </div>

    <div v-if="pageLoading" class="glass-card stack">
      <div class="skeleton skeleton-stat" />
      <div class="skeleton skeleton-line" />
    </div>

    <!-- EARN TAB -->
    <template v-else-if="tab === 'earn'">
      <div v-if="!earnEnabled" class="alert alert-warning" style="display: flex; gap: 0.5rem; align-items: center;">
        <ShieldAlert :size="16" />
        <span>VERY Earn is launching soon once final approvals are enabled.</span>
      </div>

      <section v-for="pool in pools" :key="pool.id" class="glass-card stack pool-card">
        <div class="pool-header">
          <div class="pool-meta">
            <strong class="pool-title">{{ pool.name }}</strong>
            <div class="small muted pool-wallet-line">
              <span>Earn Pool Wallet:</span>
              <span class="mono addr-wrap">{{ pool.pool_wallet_address }}</span>
              <button
                type="button"
                class="btn btn-secondary btn-sm copy-chip"
                @click="copyValue(`pool-${pool.id}`, pool.pool_wallet_address)"
              >
                <Check v-if="copiedKey === `pool-${pool.id}`" :size="11" />
                <Copy v-else :size="11" />
                {{ copiedKey === `pool-${pool.id}` ? 'Copied' : 'Copy' }}
              </button>
            </div>
          </div>
          <span class="pill pill-emerald" style="flex-shrink: 0;">
            Est. {{ (pool.current_indicative_apr_bps / 100).toFixed(2) }}% Yearly Yield
          </span>
        </div>

        <p class="small muted" style="margin: 0;">
          Earn daily VERY rewards on your idle coins. Venance only charges
          <strong>{{ (pool.platform_fee_bps / 100).toFixed(0) }}%</strong> of the interest earned—100% of your deposit stays yours.
        </p>

        <div class="grid-3 small">
          <div class="box">
            <div class="muted">Minimum Deposit</div>
            <strong class="mono">{{ formatWeiToVery(pool.min_deposit_wei) }} VERY</strong>
          </div>
          <div class="box">
            <div class="muted">Lock-up Period</div>
            <strong>{{ pool.lockup_days > 0 ? `${pool.lockup_days} days` : 'Flexible' }}</strong>
          </div>
          <div class="box">
            <div class="muted">Pool Filled</div>
            <strong class="mono">{{ formatWeiToVery(pool.total_supplied_wei) }} / {{ formatWeiToVery(pool.capacity_wei) }} VERY</strong>
          </div>
        </div>

        <form class="stack" @submit.prevent="initiateSupply(pool)">
          <div style="display: flex; gap: 0.5rem; flex-wrap: wrap;">
            <input
              v-model="supplyVery"
              class="input mono"
              style="flex: 1 1 160px; min-width: 0;"
              placeholder="Amount in VERY (e.g. 20)"
              required
            />
            <button
              type="submit"
              class="btn btn-primary btn-sm"
              :disabled="busy || !auth.isAuthenticated || !earnEnabled || !userKycEligible"
            >
              Deposit VERY to Earn
            </button>
          </div>
          <label class="small muted" style="display: flex; gap: 0.5rem; align-items: center;">
            <input v-model="acceptEarnTerms" type="checkbox" />
            <span>I accept the {{ pool.lockup_days }}-day lock-up and variable yield terms ({{ pool.product_terms_version }}).</span>
          </label>
        </form>
      </section>

      <section v-if="positions.length > 0" class="glass-card stack">
        <h2 class="section-title">Your Earn Deposits</h2>
        <div v-for="pos in positions" :key="pos.id" class="box stack">
          <div class="row-between" style="flex-wrap: wrap; gap: 0.5rem;">
            <strong class="mono">{{ pos.reference }}</strong>
            <span
              class="pill"
              :class="pos.status === 'active' || pos.status === 'withdrawn' ? 'pill-emerald' : 'pill-amber'"
            >
              {{ earnStatusLabel(pos.status) }}
            </span>
          </div>

          <div class="grid-3 small">
            <div>
              <div class="muted">Principal</div>
              <strong class="mono">{{ formatWeiToVery(pos.principal_wei || pos.expected_deposit_wei) }} VERY</strong>
            </div>
            <div>
              <div class="muted">Interest Earned (Net)</div>
              <strong class="mono" style="color: #34d399;">+{{ formatWeiToVery(pos.accrued_yield_wei, 6) }} VERY</strong>
            </div>
            <div>
              <div class="muted">Unlocks On</div>
              <strong>{{ pos.unlocks_at ? formatIsoDate(pos.unlocks_at) : 'After deposit' }}</strong>
            </div>
          </div>

          <div v-if="pos.status === 'awaiting_deposit'" class="stack" style="gap: 0.5rem;">
            <div class="small addr-wrap" style="display: flex; gap: 0.5rem; align-items: center; flex-wrap: wrap;">
              <span class="addr-wrap">Send exact <strong class="mono">{{ formatExactVeryForCopy(pos.expected_deposit_wei) }} VERY</strong> to <span class="mono addr-wrap">{{ pos.pool.pool_wallet_address }}</span></span>
              <button
                type="button"
                class="btn btn-secondary btn-sm"
                style="padding: 0.2rem 0.5rem;"
                @click="copyValue(`ern-${pos.id}`, formatExactVeryForCopy(pos.expected_deposit_wei))"
              >
                <Check v-if="copiedKey === `ern-${pos.id}`" :size="12" />
                <Copy v-else :size="12" />
                {{ copiedKey === `ern-${pos.id}` ? 'Copied' : 'Copy Amount' }}
              </button>
            </div>
            <div style="display: flex; gap: 0.5rem; flex-wrap: wrap;">
              <input v-model="supplyTxHashes[pos.id]" class="input mono" style="flex: 1 1 200px; min-width: 0;" placeholder="Paste 0x... transaction hash" />
              <button type="button" class="btn btn-primary btn-sm" :disabled="busy" @click="confirmSupplyTx(pos.id)">Verify Deposit</button>
            </div>
          </div>

          <div v-if="pos.status === 'active'" style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.5rem;">
            <span class="small muted">Available to withdraw once lock-up ends.</span>
            <button type="button" class="btn btn-secondary btn-sm" :disabled="busy" @click="withdrawPosition(pos.id)">
              Request Withdrawal
            </button>
          </div>

          <div v-if="pos.withdrawal_tx_hash" class="small muted mono addr-wrap">
            Payout Tx: {{ pos.withdrawal_tx_hash }}
          </div>
        </div>
      </section>
    </template>

    <!-- BORROW TAB -->
    <template v-else>
      <div v-if="!loansEnabled" class="alert alert-warning" style="display: flex; gap: 0.5rem; align-items: center;">
        <ShieldAlert :size="16" />
        <span>Collateralized Naira borrowing is launching soon.</span>
      </div>

      <section class="glass-card stack">
        <div class="row-between" style="flex-wrap: wrap; gap: 0.5rem;">
          <div>
            <h2 class="section-title" style="display: flex; align-items: center; gap: 0.45rem;">
              <Calculator :size="18" color="#34d399" /> Borrow Cash (NGN) with VERY Collateral
            </h2>
            <p class="small muted" style="margin: 0.2rem 0 0;">
              Keep ownership of your VERY coins while accessing up to
              <strong>{{ ((loanTerms?.initial_ltv_bps ?? 5000) / 100).toFixed(0) }}%</strong> of their value in Naira.
            </p>
          </div>
          <span v-if="valuation?.rate_kobo_per_very" class="pill pill-cyan">
            1 VERY ≈ {{ formatKoboToNgn(valuation.rate_kobo_per_very) }}
            ({{ valuation.source === 'admin_fallback' ? 'Admin Rate' : valuation.source === 'global_oracle' ? 'Global Oracle' : 'Live Market' }})
          </span>
          <span v-else class="pill pill-amber">Market Rate Updating</span>
        </div>

        <div v-if="loanTerms" class="grid-3 small">
          <div class="box">
            <div class="muted">Yearly Interest Rate</div>
            <strong class="mono">{{ (loanTerms.base_apr_bps / 100).toFixed(2) }}% APR</strong>
          </div>
          <div class="box">
            <div class="muted">One-Time Setup Fee</div>
            <strong class="mono">{{ (loanTerms.origination_fee_bps / 100).toFixed(2) }}% deducted from payout</strong>
          </div>
          <div class="box">
            <div class="muted">Alert / Liquidation Level</div>
            <strong class="mono">{{ (loanTerms.margin_call_ltv_bps / 100).toFixed(0) }}% / {{ (loanTerms.liquidation_ltv_bps / 100).toFixed(0) }}% LTV</strong>
          </div>
        </div>

        <form class="stack" @submit.prevent="applyLoan">
          <div class="grid-3">
            <div class="field">
              <label>VERY Collateral Amount</label>
              <input v-model="collateralVery" class="input mono" required />
            </div>
            <div class="field">
              <label>NGN Amount to Borrow</label>
              <input v-model="borrowNgn" class="input mono" required />
            </div>
            <div class="field">
              <label>Loan Duration (Days)</label>
              <select v-model.number="loanTermDays" class="select">
                <option :value="14">14 Days</option>
                <option :value="30">30 Days</option>
                <option :value="60">60 Days</option>
                <option :value="90">90 Days</option>
              </select>
            </div>
          </div>

          <div v-if="calcSummary" class="box stack small" style="gap: 0.35rem;">
            <div class="row-between">
              <span class="muted">Collateral Value ({{ collateralVery }} VERY)</span>
              <strong class="mono">{{ formatKoboToNgn(calcSummary.collateralValueKobo) }}</strong>
            </div>
            <div class="row-between">
              <span class="muted">Max Safe Borrow Limit</span>
              <strong class="mono">{{ formatKoboToNgn(calcSummary.maxBorrowKobo) }}</strong>
            </div>
            <div class="row-between">
              <span class="muted">Setup Fee (Deducted Upfront)</span>
              <strong class="mono">-{{ formatKoboToNgn(calcSummary.feeKobo) }}</strong>
            </div>
            <div class="row-between">
              <span><strong>Net Cash to Your Bank</strong></span>
              <strong class="mono" style="color: #34d399;">{{ formatKoboToNgn(calcSummary.netToBankKobo) }}</strong>
            </div>
            <div class="row-between">
              <span class="muted">Estimated Total Repayment ({{ loanTermDays }}d)</span>
              <strong class="mono">{{ formatKoboToNgn(calcSummary.totalRepayKobo) }}</strong>
            </div>
            <div v-if="calcSummary.exceedsMax" style="color: var(--accent-rose); font-weight: 600;">
              Requested NGN exceeds the {{ ((loanTerms?.initial_ltv_bps ?? 5000) / 100).toFixed(0) }}% maximum borrow limit for this collateral.
            </div>
          </div>

          <div class="field">
            <label>Your KYC-Matched Bank Account</label>
            <select v-model.number="loanPayoutId" class="select" required>
              <option v-for="acc in payoutAccounts" :key="acc.id" :value="acc.id">
                {{ acc.bank_name }} • {{ acc.account_number }}
              </option>
            </select>
          </div>

          <label class="small muted" style="display: flex; gap: 0.5rem; align-items: center;">
            <input v-model="acceptLoanTerms" type="checkbox" />
            <span>
              I understand that if VERY drops sharply and pushes my loan ratio to {{ ((loanTerms?.margin_call_ltv_bps ?? 6500) / 100).toFixed(0) }}%,
              I have {{ loanTerms?.cure_period_hours ?? 24 }} hours to repay part of the loan before liquidation at {{ ((loanTerms?.liquidation_ltv_bps ?? 7500) / 100).toFixed(0) }}%.
            </span>
          </label>
          <button
            type="submit"
            class="btn btn-primary btn-sm"
            :disabled="busy || !auth.isAuthenticated || !loansEnabled || !userKycEligible || Boolean(calcSummary?.exceedsMax)"
          >
            Apply &amp; Lock Collateral
          </button>
        </form>
      </section>

      <section v-if="loans.length > 0" class="glass-card stack">
        <h2 class="section-title">Your Collateral Loans</h2>
        <div v-for="loan in loans" :key="loan.id" class="box stack">
          <div class="row-between" style="flex-wrap: wrap; gap: 0.5rem;">
            <strong class="mono">{{ loan.reference }}</strong>
            <div style="display: flex; gap: 0.4rem; flex-wrap: wrap;">
              <span class="pill" :class="loan.status === 'active' || loan.status === 'repaid' ? 'pill-emerald' : 'pill-amber'">
                {{ loan.status }} • Ratio {{ (loan.current_ltv_bps / 100).toFixed(1) }}%
              </span>
              <span class="pill pill-cyan">{{ loanDisbursementLabel(loan.disbursement_status) }}</span>
            </div>
          </div>

          <div class="grid-3 small">
            <div>
              <div class="muted">Loan Principal</div>
              <strong class="mono">{{ formatKoboToNgn(loan.principal_ngn_kobo) }}</strong>
            </div>
            <div>
              <div class="muted">Total Repaid</div>
              <strong class="mono">{{ formatKoboToNgn(loan.repaid_ngn_kobo) }}</strong>
            </div>
            <div>
              <div class="muted">Collateral Status</div>
              <strong>{{ collateralStatusLabel(loan.collateral_position.status) }}</strong>
            </div>
          </div>

          <div v-if="loan.disbursement_reference" class="small muted mono addr-wrap">
            Bank Transfer Ref: {{ loan.disbursement_reference }}
          </div>
          <div v-if="loan.collateral_position.release_tx_hash" class="small muted mono addr-wrap">
            Collateral Return Tx: {{ loan.collateral_position.release_tx_hash }}
          </div>

          <div v-if="loan.status === 'awaiting_collateral'" class="stack" style="gap: 0.5rem;">
            <div class="small addr-wrap" style="display: flex; gap: 0.5rem; align-items: center; flex-wrap: wrap;">
              <span class="addr-wrap">
                Send exact <strong class="mono">{{ formatExactVeryForCopy(loan.collateral_position.expected_deposit_wei) }} VERY</strong>
                to Vault <span class="mono addr-wrap">{{ loan.collateral_position.vault_address }}</span>
              </span>
              <button
                type="button"
                class="btn btn-secondary btn-sm"
                style="padding: 0.2rem 0.5rem;"
                @click="copyValue(`col-${loan.id}`, formatExactVeryForCopy(loan.collateral_position.expected_deposit_wei))"
              >
                <Check v-if="copiedKey === `col-${loan.id}`" :size="12" />
                <Copy v-else :size="12" />
                {{ copiedKey === `col-${loan.id}` ? 'Copied' : 'Copy Amount' }}
              </button>
            </div>
            <div style="display: flex; gap: 0.5rem; flex-wrap: wrap;">
              <input v-model="collateralTxHashes[loan.id]" class="input mono" style="flex: 1 1 200px; min-width: 0;" placeholder="Paste 0x... collateral tx hash" />
              <button type="button" class="btn btn-primary btn-sm" :disabled="busy" @click="confirmCollateralTx(loan.id)">Confirm Collateral</button>
            </div>
          </div>

          <div v-if="['active', 'margin_call'].includes(loan.status)" style="display: flex; gap: 0.5rem; flex-wrap: wrap;">
            <input v-model="repayAmountNgn" class="input mono" style="flex: 1 1 120px; min-width: 0;" placeholder="NGN amount" />
            <button type="button" class="btn btn-secondary btn-sm" :disabled="busy" @click="initRepayPaystack(loan.id)">
              1. Pay via Paystack
            </button>
            <input v-model="repayPaymentRef" class="input mono" style="flex: 1 1 180px; min-width: 0;" placeholder="Payment ref" />
            <button type="button" class="btn btn-primary btn-sm" :disabled="busy" @click="repayLoan(loan.id)">
              2. Complete Repayment
            </button>
          </div>
        </div>
      </section>
    </template>

    <!-- Scrollable How It Works Modal -->
    <div v-if="showHowItWorks" class="modal-backdrop" @click.self="showHowItWorks = false">
      <div class="glass-card modal-card stack">
        <div class="row-between">
          <h2 class="section-title">How VERY Earn &amp; Borrowing Works</h2>
          <button type="button" class="btn btn-secondary btn-sm" @click="showHowItWorks = false">
            <X :size="15" /> Close
          </button>
        </div>

        <div class="modal-scroll stack small">
          <div class="box stack">
            <strong>1. VERY Earn (Grow Your Idle VERY)</strong>
            <p class="muted" style="margin: 0;">
              Think of VERY Earn like a fixed crypto savings vault. Instead of letting your VERY sit idle, you lock it in our segregated Earn Pool for 7 days and earn daily interest paid in VERY.
            </p>
            <ul class="muted" style="margin: 0; padding-left: 1.15rem;">
              <li><strong>Daily Yield:</strong> Rewards are calculated daily from our annual yield rate.</li>
              <li><strong>Fee on Profit Only:</strong> Venance keeps a small {{ ((pools[0]?.platform_fee_bps ?? 1000) / 100).toFixed(0) }}% fee strictly from the interest you earn. Your deposited principal is never taxed.</li>
              <li><strong>Safe Custody:</strong> Earn deposits live in a dedicated wallet completely separate from P2P Escrow and Loan Collateral.</li>
              <li><strong>Easy Withdrawal:</strong> Once your lock-up finishes, click Request Withdrawal to receive your principal plus net VERY interest back to your linked wallet.</li>
            </ul>
          </div>

          <div class="box stack">
            <strong>2. Borrow NGN (Cash Without Selling Your VERY)</strong>
            <p class="muted" style="margin: 0;">
              Need Naira today but don't want to sell your VERY early? Lock your VERY as security (collateral) in our Collateral Vault and get Naira sent straight to your bank account.
            </p>
            <ul class="muted" style="margin: 0; padding-left: 1.15rem;">
              <li><strong>Borrow Limit (Up to {{ ((loanTerms?.initial_ltv_bps ?? 5000) / 100).toFixed(0) }}%):</strong> If your locked VERY is worth ₦200,000, you can borrow up to ₦100,000.</li>
              <li><strong>Clear Costs:</strong> A one-time {{ ((loanTerms?.origination_fee_bps ?? 100) / 100).toFixed(2) }}% setup fee is deducted from your payout, plus {{ ((loanTerms?.base_apr_bps ?? 1800) / 100).toFixed(1) }}% annual interest calculated only for the days the loan is open.</li>
              <li><strong>Price Protection:</strong> If VERY price falls and pushes your loan ratio to {{ ((loanTerms?.margin_call_ltv_bps ?? 6500) / 100).toFixed(0) }}%, we send a margin call giving you {{ loanTerms?.cure_period_hours ?? 24 }} hours to repay part of the debt before automatic liquidation at {{ ((loanTerms?.liquidation_ltv_bps ?? 7500) / 100).toFixed(0) }}%.</li>
              <li><strong>100% Collateral Return:</strong> Repay your Naira principal and interest anytime, and your exact VERY collateral is returned to your linked wallet.</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pool-card {
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
}

.pool-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 0.65rem;
  min-width: 0;
}

.pool-meta {
  flex: 1 1 220px;
  min-width: 0;
  max-width: 100%;
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

.pool-title {
  overflow-wrap: anywhere;
  line-height: 1.3;
}

.pool-wallet-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem;
  min-width: 0;
  max-width: 100%;
}

.addr-wrap {
  overflow-wrap: anywhere;
  word-break: break-word;
  min-width: 0;
  max-width: 100%;
}

.copy-chip {
  padding: 0.16rem 0.48rem;
  font-size: 0.72rem;
  border-radius: 8px;
}

.box {
  padding: 0.75rem;
  border-radius: 12px;
  border: 1px solid var(--border-subtle);
  background: rgba(7, 11, 18, 0.65);
  min-width: 0;
  max-width: 100%;
}

.modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgba(3, 6, 12, 0.78);
  backdrop-filter: blur(8px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1rem;
}

.modal-card {
  width: min(640px, 100%);
  max-height: 85vh;
  display: flex;
  flex-direction: column;
}

.modal-scroll {
  overflow-y: auto;
  padding-right: 0.25rem;
}
</style>
