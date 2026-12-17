<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { Eye, EyeOff, KeyRound, ShieldCheck, UserCircle2 } from '@lucide/vue';
import { ApiError } from '@/lib/api';
import { formatIsoDate } from '@/lib/formatters';
import { useAuthStore } from '@/stores/auth';

const auth = useAuthStore();

const pageLoading = ref(true);
const busyProfile = ref(false);
const busyPin = ref(false);
const busyKyc = ref(false);
const errorMsg = ref('');
const successMsg = ref('');
const fieldErrors = ref<Record<string, string[]>>({});

const kycTier = ref<1 | 2 | 3>(1);
const idType = ref<'bvn' | 'nin'>('bvn');
const idNumber = ref('');
const kycDob = ref('');

const firstName = ref('');
const middleName = ref('');
const lastName = ref('');
const recoveryEmail = ref('');
const dateOfBirth = ref('');

const currentPin = ref('');
const newPin = ref('');
const confirmPin = ref('');
const showPins = ref(false);

function syncFormFromStore(): void {
  const u = auth.user;
  if (!u) return;
  firstName.value = u.profile?.first_name ?? '';
  middleName.value = u.profile?.middle_name ?? '';
  lastName.value = u.profile?.last_name ?? '';
  recoveryEmail.value = u.recovery_email ?? '';
  dateOfBirth.value = u.profile?.date_of_birth ?? '';
  if (!kycDob.value && u.profile?.date_of_birth) {
    kycDob.value = u.profile.date_of_birth;
  }
}

function fieldError(name: string): string {
  return fieldErrors.value[name]?.[0] ?? '';
}

async function loadProfile(): Promise<void> {
  try {
    await Promise.all([auth.fetchMe(), auth.fetchKyc()]);
    syncFormFromStore();
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'Unable to load profile details.';
  } finally {
    pageLoading.value = false;
  }
}

async function saveProfile(): Promise<void> {
  errorMsg.value = '';
  successMsg.value = '';
  fieldErrors.value = {};
  busyProfile.value = true;
  try {
    await auth.updateProfile({
      first_name: firstName.value.trim(),
      middle_name: middleName.value.trim() || null,
      last_name: lastName.value.trim(),
      recovery_email: recoveryEmail.value.trim() || null,
      date_of_birth: dateOfBirth.value || null,
    });
    syncFormFromStore();
    successMsg.value = 'Profile details updated successfully.';
  } catch (err) {
    if (err instanceof ApiError) {
      fieldErrors.value = err.errors;
      errorMsg.value = err.firstDetail();
    } else {
      errorMsg.value = 'Unable to update profile details.';
    }
  } finally {
    busyProfile.value = false;
  }
}

async function savePin(): Promise<void> {
  errorMsg.value = '';
  successMsg.value = '';
  fieldErrors.value = {};

  if (newPin.value !== confirmPin.value) {
    fieldErrors.value = { new_pin: ['New PIN and confirmation do not match.'] };
    errorMsg.value = 'New PIN and confirmation do not match.';
    return;
  }

  busyPin.value = true;
  try {
    const message = await auth.updatePin({
      current_pin: currentPin.value,
      new_pin: newPin.value,
    });
    currentPin.value = '';
    newPin.value = '';
    confirmPin.value = '';
    successMsg.value = message;
  } catch (err) {
    if (err instanceof ApiError) {
      fieldErrors.value = err.errors;
      errorMsg.value = err.firstDetail();
    } else {
      errorMsg.value = 'Unable to update security PIN.';
    }
  } finally {
    busyPin.value = false;
  }
}

async function submitKycCase(): Promise<void> {
  errorMsg.value = '';
  successMsg.value = '';
  busyKyc.value = true;
  try {
    await auth.submitKyc({
      target_tier: kycTier.value,
      id_type: idType.value,
      id_number: idNumber.value.trim(),
      date_of_birth: kycDob.value || dateOfBirth.value || undefined,
    });
    await auth.fetchMe();
    idNumber.value = '';
    successMsg.value = 'KYC verification submitted for compliance review.';
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : 'KYC submission failed.';
  } finally {
    busyKyc.value = false;
  }
}

onMounted(loadProfile);
</script>

<template>
  <div class="stack">
    <div v-if="errorMsg" class="alert alert-error">{{ errorMsg }}</div>
    <div v-if="successMsg" class="alert alert-success">{{ successMsg }}</div>

    <div class="glass-card row-between">
      <div>
        <h1 class="section-title" style="display: flex; align-items: center; gap: 0.45rem;">
          <UserCircle2 :size="20" color="#34d399" /> Profile &amp; Security
        </h1>
        <p class="small muted" style="margin: 0;">Manage your KYC legal name, recovery email, and 6-digit PIN.</p>
      </div>
      <span class="pill pill-emerald">
        <ShieldCheck :size="13" /> KYC Tier {{ auth.user?.kyc_tier ?? 0 }}
      </span>
    </div>

    <div v-if="pageLoading" class="grid-2">
      <div class="glass-card stack">
        <div class="skeleton skeleton-stat" />
        <div class="skeleton skeleton-line" />
      </div>
      <div class="glass-card stack">
        <div class="skeleton skeleton-stat" />
        <div class="skeleton skeleton-line" />
      </div>
    </div>

    <template v-else>
      <div class="grid-2">
        <!-- Personal & KYC Identity -->
        <section class="glass-card stack">
          <h2 class="section-title">Personal &amp; KYC Details</h2>
          <div class="alert alert-warning small" style="padding: 0.55rem 0.75rem;">
            Your legal name must match your Nigerian bank account and BVN/NIN for payouts and KYC verification.
          </div>

          <form class="stack" @submit.prevent="saveProfile">
            <div class="field">
              <label>Registered Mobile Number</label>
              <input :value="auth.user?.phone ?? ''" class="input mono" disabled />
            </div>

            <div class="grid-3">
              <div class="field">
                <label for="prof-first">First Name</label>
                <input id="prof-first" v-model="firstName" class="input" required />
                <span v-if="fieldError('first_name')" class="field-err">{{ fieldError('first_name') }}</span>
              </div>
              <div class="field">
                <label for="prof-middle">Middle Name</label>
                <input id="prof-middle" v-model="middleName" class="input" placeholder="Optional" />
                <span v-if="fieldError('middle_name')" class="field-err">{{ fieldError('middle_name') }}</span>
              </div>
              <div class="field">
                <label for="prof-last">Last Name</label>
                <input id="prof-last" v-model="lastName" class="input" required />
                <span v-if="fieldError('last_name')" class="field-err">{{ fieldError('last_name') }}</span>
              </div>
            </div>

            <div class="grid-2">
              <div class="field">
                <label for="prof-email">Recovery Email</label>
                <input id="prof-email" v-model="recoveryEmail" type="email" class="input" placeholder="you@example.com" />
                <span v-if="fieldError('recovery_email')" class="field-err">{{ fieldError('recovery_email') }}</span>
              </div>
              <div class="field">
                <label for="prof-dob">Date of Birth</label>
                <input id="prof-dob" v-model="dateOfBirth" type="date" class="input" />
                <span v-if="fieldError('date_of_birth')" class="field-err">{{ fieldError('date_of_birth') }}</span>
              </div>
            </div>

            <button type="submit" class="btn btn-primary btn-sm" :disabled="busyProfile">
              {{ busyProfile ? 'Saving...' : 'Save Profile Details' }}
            </button>
          </form>
        </section>

        <!-- Security PIN Update -->
        <section class="glass-card stack">
          <div class="row-between">
            <h2 class="section-title" style="display: flex; align-items: center; gap: 0.45rem;">
              <KeyRound :size="18" color="#22d3ee" /> Update Security PIN
            </h2>
            <button type="button" class="btn btn-secondary btn-sm" @click="showPins = !showPins">
              <EyeOff v-if="showPins" :size="14" />
              <Eye v-else :size="14" />
              <span>{{ showPins ? 'Hide' : 'Show' }}</span>
            </button>
          </div>

          <form class="stack" @submit.prevent="savePin">
            <div class="field">
              <label for="cur-pin">Current 6-Digit PIN</label>
              <input
                id="cur-pin"
                v-model="currentPin"
                :type="showPins ? 'text' : 'password'"
                inputmode="numeric"
                maxlength="6"
                pattern="\d{6}"
                class="input mono"
                placeholder="••••••"
                required
              />
              <span v-if="fieldError('current_pin')" class="field-err">{{ fieldError('current_pin') }}</span>
            </div>

            <div class="field">
              <label for="new-pin">New 6-Digit PIN</label>
              <input
                id="new-pin"
                v-model="newPin"
                :type="showPins ? 'text' : 'password'"
                inputmode="numeric"
                maxlength="6"
                pattern="\d{6}"
                class="input mono"
                placeholder="••••••"
                required
              />
              <span v-if="fieldError('new_pin')" class="field-err">{{ fieldError('new_pin') }}</span>
            </div>

            <div class="field">
              <label for="conf-pin">Confirm New PIN</label>
              <input
                id="conf-pin"
                v-model="confirmPin"
                :type="showPins ? 'text' : 'password'"
                inputmode="numeric"
                maxlength="6"
                pattern="\d{6}"
                class="input mono"
                placeholder="••••••"
                required
              />
            </div>

            <button type="submit" class="btn btn-secondary btn-sm" :disabled="busyPin">
              {{ busyPin ? 'Updating...' : 'Change 6-Digit PIN' }}
            </button>
          </form>

          <div v-if="auth.consents.length > 0" class="stack" style="gap: 0.35rem; border-top: 1px solid var(--border-subtle); padding-top: 0.75rem;">
            <div class="small muted">Accepted Policies</div>
            <div v-for="c in auth.consents" :key="c.policy_type" class="row-between small">
              <span class="mono">{{ c.policy_type }}</span>
              <span class="muted">v{{ c.policy_version }} • {{ formatIsoDate(c.accepted_at) }}</span>
            </div>
          </div>
        </section>
      </div>

      <!-- KYC Verification Tier 1-3 -->
      <section class="glass-card stack">
        <div class="row-between">
          <div>
            <h2 class="section-title" style="display: flex; align-items: center; gap: 0.45rem;">
              <ShieldCheck :size="18" color="#34d399" /> Identity Verification (KYC)
            </h2>
            <p class="small muted" style="margin: 0.2rem 0 0;">
              Verify your BVN or NIN to unlock VERY Earn, Collateral Borrowing, and higher trading limits.
            </p>
          </div>
          <span class="pill pill-emerald">Tier {{ auth.user?.kyc_tier ?? 0 }}</span>
        </div>

        <form class="stack" @submit.prevent="submitKycCase">
          <div class="grid-2">
            <div class="field">
              <label>Target Tier</label>
              <select v-model.number="kycTier" class="select">
                <option :value="1">Tier 1 (Earn, Borrowing &amp; P2P)</option>
                <option :value="2">Tier 2 (Higher Daily Limits)</option>
                <option :value="3">Tier 3 (Maximum Limits)</option>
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
              <input
                v-model="idNumber"
                class="input mono"
                inputmode="numeric"
                maxlength="11"
                placeholder="12345678901"
                required
              />
            </div>
            <div class="field">
              <label>Date of Birth</label>
              <input v-model="kycDob" type="date" class="input" />
            </div>
          </div>
          <div>
            <button type="submit" class="btn btn-primary btn-sm" :disabled="busyKyc">
              {{ busyKyc ? 'Submitting...' : 'Submit KYC Verification' }}
            </button>
          </div>
        </form>

        <div v-if="auth.kycCases.length > 0" class="stack" style="gap: 0.45rem;">
          <div class="small muted">KYC Verification History</div>
          <div
            v-for="c in auth.kycCases"
            :key="c.id"
            class="small stack"
            style="gap: 0.3rem; padding: 0.75rem; border-radius: 12px; border: 1px solid var(--border-subtle); background: rgba(7, 11, 18, 0.65);"
          >
            <div class="row-between">
              <span>Tier {{ c.target_tier }} • {{ formatIsoDate(c.created_at) }}</span>
              <span
                class="pill"
                :class="
                  c.status === 'approved'
                    ? 'pill-emerald'
                    : c.status === 'rejected'
                      ? 'pill-rose'
                      : 'pill-amber'
                "
              >
                {{ c.status }}
              </span>
            </div>
            <div v-if="c.review_notes" class="muted">{{ c.review_notes }}</div>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.field-err {
  color: var(--accent-rose);
  font-size: 0.78rem;
  font-weight: 600;
}
</style>
