<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { Landmark, ShieldAlert } from '@lucide/vue';
import { ApiError, apiRequest } from '@/lib/api';
import { formatKoboToNgn, formatWeiToVery, newIdempotencyKey, parseNgnToKobo, parseVeryToWei } from '@/lib/formatters';
import { useAuthStore } from '@/stores/auth';

interface LendingPoolItem {
  id: number;
  name: string;
  pool_wallet_address: string;
  product_terms_version: string;
  risk_disclosure_summary: string;
  utilization_bps: number;
  current_indicative_apr_bps: number;
  total_supplied_wei: string;
  capacity_wei: string;
  lockup_days: number;
}

interface EarnPositionItem {
  id: number;
  reference: string;
  expected_deposit_wei: string;
  principal_wei: string;
  status: string;
  pool: { name: string; pool_wallet_address: string };
}

interface LoanItem {
  id: number;
  reference: string;
  principal_ngn_kobo: number;
  repaid_ngn_kobo: number;
  current_ltv_bps: number;
  margin_call_ltv_bps: number;
  liquidation_ltv_bps: number;
  status: string;
  collateral_position: {
    vault_address: string;
    expected_deposit_wei: string;
    locked_very_wei: string;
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
}

const auth = useAuthStore();
const tab = ref<'earn' | 'loans'>('loans');
const earnEnabled = ref(false);
const loansEnabled = ref(false);
const minKycTier = ref(2);
const loanTerms = ref<LoanTerms | null>(null);

const pools = ref<LendingPoolItem[]>([]);
const positions = ref<EarnPositionItem[]>([]);
const loans = ref<LoanItem[]>([]);
const payoutAccounts = ref<Array<{ id: number; bank_name: string; account_number: string }>>([]);

const supplyWeiVery = ref('20');
const acceptEarnTerms = ref(false);
const supplyTxHash = ref('');

const collateralVery = ref('200');
const borrowNgn = ref('10000');
const loanPayoutId = ref<number | undefined>(undefined);
const acceptLoanTerms = ref(false);
const collateralTxHash = ref('');
const repayAmountNgn = ref('5000');
const repayPaymentRef = ref('');

const busy = ref(false);
const pageLoading = ref(true);
const errorMsg = ref('');
const successMsg = ref('');

async function loadAll(): Promise<void> {
  try {
    const pRes = await apiRequest<{
      earn_enabled: boolean;
      loans_enabled: boolean;
      min_kyc_tier?: number;
      loan_terms?: LoanTerms;
      pools: LendingPoolItem[];
    }>('/earn/pools', { auth: false });
    earnEnabled.value = pRes.earn_enabled;
    loansEnabled.value = pRes.loans_enabled;
    if (typeof pRes.min_kyc_tier === 'number') minKycTier.value = pRes.min_kyc_tier;
    if (pRes.loan_terms) loanTerms.value = pRes.loan_terms;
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
  busy.value = true;
  try {
    await apiRequest('/earn/positions', {
      method: 'POST',
      body: {
        pool_id: pool.id,
        amount_wei: parseVeryToWei(supplyWeiVery.value),
        accept_terms: acceptEarnTerms.value,
        terms_version: pool.product_terms_version,
      },
    });
    successMsg.value = 'Earn supply created. Send exact VERY to segregated pool wallet.';
    await loadAll();
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Supply creation rejected.';
  } finally {
    busy.value = false;
  }
}

async function confirmSupplyTx(posId: number): Promise<void> {
  errorMsg.value = '';
  busy.value = true;
  try {
    await apiRequest(`/earn/positions/${posId}/deposit-hash`, {
      method: 'POST',
      body: { tx_hash: supplyTxHash.value },
    });
    successMsg.value = 'Earn pool deposit verified on-chain.';
    await loadAll();
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Deposit confirmation failed.';
  } finally {
    busy.value = false;
  }
}

async function withdrawPosition(posId: number): Promise<void> {
  errorMsg.value = '';
  busy.value = true;
  try {
    await apiRequest(`/earn/positions/${posId}/withdraw`, {
      method: 'POST',
      idempotencyKey: newIdempotencyKey('ernwd'),
    });
    successMsg.value = 'Withdrawal processed.';
    await loadAll();
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Withdrawal failed.';
  } finally {
    busy.value = false;
  }
}

async function applyLoan(): Promise<void> {
  errorMsg.value = '';
  busy.value = true;
  try {
    await apiRequest('/loans/apply', {
      method: 'POST',
      body: {
        collateral_very_wei: parseVeryToWei(collateralVery.value),
        principal_ngn_kobo: parseNgnToKobo(borrowNgn.value),
        payout_account_id: loanPayoutId.value,
        term_days: 30,
        accept_terms: acceptLoanTerms.value,
      },
    });
    successMsg.value = 'Loan initiated. Deposit collateral to segregated vault address.';
    await loadAll();
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Loan application rejected.';
  } finally {
    busy.value = false;
  }
}

async function confirmCollateralTx(loanId: number): Promise<void> {
  errorMsg.value = '';
  busy.value = true;
  try {
    await apiRequest(`/loans/${loanId}/collateral-hash`, {
      method: 'POST',
      body: { tx_hash: collateralTxHash.value },
    });
    successMsg.value = 'Collateral locked and NGN loan activated.';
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
    successMsg.value = `Paystack loan repayment initialized (Ref: ${res.payment.reference}). Complete checkout at ${res.payment.authorization_url}.`;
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
    successMsg.value = 'Repayment applied.';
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

    <div class="glass-card row-between">
      <div>
        <h1 class="section-title" style="display: flex; align-items: center; gap: 0.45rem;">
          <Landmark :size="19" color="#fbbf24" /> Earn &amp; Borrowing
        </h1>
        <p class="small muted" style="margin: 0;">
          Yield pools &amp; NGN credit • KYC Tier {{ minKycTier }}+
        </p>
      </div>
      <div class="tabs">
        <button type="button" class="tab-btn" :class="{ active: tab === 'loans' }" @click="tab = 'loans'">Loans</button>
        <button type="button" class="tab-btn" :class="{ active: tab === 'earn' }" @click="tab = 'earn'">Earn Pools</button>
      </div>
    </div>

    <div v-if="pageLoading" class="glass-card stack">
      <div class="skeleton skeleton-stat" />
      <div class="skeleton skeleton-line" />
    </div>

    <!-- Borrowing Tab -->
    <template v-else-if="tab === 'loans'">
      <div v-if="!loansEnabled" class="alert alert-warning" style="display: flex; gap: 0.5rem; align-items: center;">
        <ShieldAlert :size="16" />
        <span>Collateralized VERY borrowing is launching soon.</span>
      </div>

      <section class="glass-card stack">
        <h2 class="section-title">
          Apply for Over-Collateralized NGN Loan ({{ ((loanTerms?.initial_ltv_bps ?? 5000) / 100).toFixed(0) }}% Max Initial LTV)
        </h2>
        <div v-if="loanTerms" class="small muted">
          Base APR: <strong class="mono">{{ (loanTerms.base_apr_bps / 100).toFixed(2) }}%</strong>
          • Origination Fee: <strong class="mono">{{ (loanTerms.origination_fee_bps / 100).toFixed(2) }}%</strong>
          • Margin Call: <strong class="mono">{{ (loanTerms.margin_call_ltv_bps / 100).toFixed(0) }}%</strong>
          • Liquidation: <strong class="mono">{{ (loanTerms.liquidation_ltv_bps / 100).toFixed(0) }}%</strong>
          ({{ loanTerms.cure_period_hours }}h cure window)
        </div>
        <form class="stack" @submit.prevent="applyLoan">
          <div class="grid-3">
            <div class="field">
              <label>VERY Collateral</label>
              <input v-model="collateralVery" class="input mono" required />
            </div>
            <div class="field">
              <label>NGN Principal Requested</label>
              <input v-model="borrowNgn" class="input mono" required />
            </div>
            <div class="field">
              <label>KYC-Matched NGN Bank Account</label>
              <select v-model.number="loanPayoutId" class="select" required>
                <option v-for="acc in payoutAccounts" :key="acc.id" :value="acc.id">
                  {{ acc.bank_name }} • {{ acc.account_number }}
                </option>
              </select>
            </div>
          </div>
          <label class="small muted" style="display: flex; gap: 0.5rem; align-items: center;">
            <input v-model="acceptLoanTerms" type="checkbox" />
            <span>
              I understand margin calls ({{ ((loanTerms?.margin_call_ltv_bps ?? 6500) / 100).toFixed(0) }}% LTV),
              {{ loanTerms?.cure_period_hours ?? 24 }}h cure windows, and liquidation rules ({{ ((loanTerms?.liquidation_ltv_bps ?? 7500) / 100).toFixed(0) }}% LTV).
            </span>
          </label>
          <button type="submit" class="btn btn-primary btn-sm" :disabled="busy || !auth.isAuthenticated || !loansEnabled">
            Apply for Loan
          </button>
        </form>
      </section>

      <section v-if="loans.length > 0" class="glass-card stack">
        <h2 class="section-title">Your Collateralized Loans</h2>
        <div v-for="loan in loans" :key="loan.id" class="box stack">
          <div class="row-between">
            <strong class="mono">{{ loan.reference }}</strong>
            <span class="pill" :class="loan.status === 'active' || loan.status === 'repaid' ? 'pill-emerald' : 'pill-amber'">
              {{ loan.status }} • LTV {{ (loan.current_ltv_bps / 100).toFixed(2) }}%
            </span>
          </div>
          <div class="small muted">
            Principal: <strong class="mono">{{ formatKoboToNgn(loan.principal_ngn_kobo) }}</strong>
            • Repaid: <strong class="mono">{{ formatKoboToNgn(loan.repaid_ngn_kobo) }}</strong>
            • Segregated Vault: <span class="mono">{{ loan.collateral_position.vault_address }}</span>
          </div>
          <div v-if="loan.status === 'awaiting_collateral'" style="display: flex; gap: 0.5rem; flex-wrap: wrap;">
            <div class="small mono muted" style="width: 100%;">
              Deposit exact {{ loan.collateral_position.expected_deposit_wei }} wei to {{ loan.collateral_position.vault_address }}
            </div>
            <input v-model="collateralTxHash" class="input mono" style="max-width: 340px;" placeholder="0x... collateral tx hash" />
            <button type="button" class="btn btn-primary btn-sm" @click="confirmCollateralTx(loan.id)">Confirm Collateral</button>
          </div>
          <div v-if="['active', 'margin_call'].includes(loan.status)" style="display: flex; gap: 0.5rem; flex-wrap: wrap;">
            <input v-model="repayAmountNgn" class="input mono" style="flex: 1 1 120px; min-width: 0;" placeholder="NGN" />
            <button type="button" class="btn btn-secondary btn-sm" :disabled="busy" @click="initRepayPaystack(loan.id)">
              1. Init Paystack
            </button>
            <input v-model="repayPaymentRef" class="input mono" style="flex: 1 1 180px; min-width: 0;" placeholder="Paystack ref (optional)" />
            <button type="button" class="btn btn-primary btn-sm" :disabled="busy" @click="repayLoan(loan.id)">
              2. Repay NGN
            </button>
          </div>
        </div>
      </section>
    </template>

    <!-- Earn Tab -->
    <template v-else>
      <div v-if="!earnEnabled" class="alert alert-warning" style="display: flex; gap: 0.5rem; align-items: center;">
        <ShieldAlert :size="16" />
        <span>VERY Earn pools are launching soon.</span>
      </div>

      <section v-for="pool in pools" :key="pool.id" class="glass-card stack">
        <div class="row-between">
          <div>
            <strong>{{ pool.name }}</strong>
            <div class="small muted">Segregated Pool Address: <span class="mono">{{ pool.pool_wallet_address }}</span></div>
          </div>
          <span class="pill pill-cyan">Indicative Variable APR: {{ (pool.current_indicative_apr_bps / 100).toFixed(2) }}%</span>
        </div>
        <p class="small muted" style="margin: 0;">{{ pool.risk_disclosure_summary }}</p>
        <div class="grid-3 small">
          <div class="box">Supplied: <strong class="mono">{{ formatWeiToVery(pool.total_supplied_wei) }} VERY</strong></div>
          <div class="box">Capacity: <strong class="mono">{{ formatWeiToVery(pool.capacity_wei) }} VERY</strong></div>
          <div class="box">Lock-up: <strong>{{ pool.lockup_days }} days</strong></div>
        </div>
        <form class="stack" @submit.prevent="initiateSupply(pool)">
          <div style="display: flex; gap: 0.5rem; flex-wrap: wrap;">
            <input v-model="supplyWeiVery" class="input mono" style="flex: 1 1 160px; min-width: 0;" placeholder="VERY amount" required />
            <button type="submit" class="btn btn-primary btn-sm" :disabled="busy || !auth.isAuthenticated || !earnEnabled">
              Supply VERY
            </button>
          </div>
          <label class="small muted" style="display: flex; gap: 0.5rem;">
            <input v-model="acceptEarnTerms" type="checkbox" />
            <span>I accept non-guaranteed variable lending pool terms ({{ pool.product_terms_version }}).</span>
          </label>
        </form>
      </section>

      <section v-if="positions.length > 0" class="glass-card stack">
        <h2 class="section-title">Your Earn Positions</h2>
        <div v-for="pos in positions" :key="pos.id" class="box stack">
          <div class="row-between">
            <strong class="mono">{{ pos.reference }}</strong>
            <span class="pill pill-emerald">{{ pos.status }}</span>
          </div>
          <div class="small muted">
            Expected Deposit: <span class="mono">{{ pos.expected_deposit_wei }} wei</span> • Principal: <strong class="mono">{{ formatWeiToVery(pos.principal_wei) }} VERY</strong>
          </div>
          <div v-if="pos.status === 'awaiting_deposit'" style="display: flex; gap: 0.5rem; flex-wrap: wrap;">
            <input v-model="supplyTxHash" class="input mono" style="flex: 1 1 200px; min-width: 0;" placeholder="0x... VeryChain tx hash" />
            <button type="button" class="btn btn-primary btn-sm" @click="confirmSupplyTx(pos.id)">Confirm Deposit</button>
          </div>
          <div v-if="pos.status === 'active'">
            <button type="button" class="btn btn-secondary btn-sm" @click="withdrawPosition(pos.id)">Withdraw Principal</button>
          </div>
        </div>
      </section>
    </template>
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
