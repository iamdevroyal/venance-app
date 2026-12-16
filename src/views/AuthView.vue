<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Eye, EyeOff, KeyRound, Smartphone } from '@lucide/vue';
import { ApiError } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';

const auth = useAuthStore();
const route = useRoute();
const router = useRouter();

type AuthMode = 'login' | 'otp-login' | 'register' | 'recover';

const mode = ref<AuthMode>('login');

const phone = ref('');
const pin = ref('');
const showPin = ref(false);
const otpCode = ref('');
const firstName = ref('');
const middleName = ref('');
const lastName = ref('');
const recoveryEmail = ref('');
const acceptedPolicies = ref(true);

const busy = ref(false);
const otpBusy = ref(false);
const errorMsg = ref('');
const infoMsg = ref('');
const fieldErrors = ref<Record<string, string[]>>({});
const otpCooldown = ref(0);
const lockoutSeconds = ref(0);

let timer: ReturnType<typeof setInterval> | null = null;

function ensureTicker(): void {
  if (timer !== null) return;
  timer = setInterval(() => {
    if (otpCooldown.value > 0) otpCooldown.value--;
    if (lockoutSeconds.value > 0) lockoutSeconds.value--;
    if (otpCooldown.value === 0 && lockoutSeconds.value === 0 && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  }, 1000);
}

onMounted(async () => {
  await auth.fetchAuthConfig();
  if (!auth.otpEnabled && (mode.value === 'otp-login' || mode.value === 'recover')) {
    mode.value = 'login';
  }
});

onUnmounted(() => {
  if (timer !== null) {
    clearInterval(timer);
    timer = null;
  }
});

function switchMode(next: AuthMode): void {
  mode.value = next;
  errorMsg.value = '';
  infoMsg.value = '';
  fieldErrors.value = {};
}

function fieldError(name: string): string {
  return fieldErrors.value[name]?.[0] ?? '';
}

function applyApiError(err: unknown, fallback: string): void {
  if (err instanceof ApiError) {
    fieldErrors.value = err.errors;
    errorMsg.value = err.firstDetail();
    if (err.status === 429 && err.payload && typeof err.payload === 'object') {
      const retry = (err.payload as Record<string, unknown>).retry_after_seconds;
      if (typeof retry === 'number' && retry > 0) {
        lockoutSeconds.value = retry;
        ensureTicker();
      }
    }
    return;
  }

  fieldErrors.value = {};
  errorMsg.value = err instanceof Error ? err.message : fallback;
}

function resolveRedirect(): string {
  const raw = typeof route.query.redirect === 'string' ? route.query.redirect : '';
  return raw.startsWith('/') && !raw.startsWith('//') ? raw : '/';
}

async function sendOtp(purpose: 'register' | 'login' | 'recovery'): Promise<void> {
  errorMsg.value = '';
  infoMsg.value = '';
  fieldErrors.value = {};
  otpBusy.value = true;

  try {
    const res = await auth.requestOtp(phone.value, purpose);
    infoMsg.value = `${res.message} (Expires in ${res.expires_in_minutes} min)`;
    otpCooldown.value = 60;
    ensureTicker();
  } catch (err) {
    applyApiError(err, 'Unable to dispatch OTP.');
  } finally {
    otpBusy.value = false;
  }
}

async function handleSubmit(): Promise<void> {
  errorMsg.value = '';
  infoMsg.value = '';
  fieldErrors.value = {};
  busy.value = true;

  try {
    if (mode.value === 'login') {
      await auth.login(phone.value, pin.value);
      await auth.fetchMe();
      await router.push(resolveRedirect());
    } else if (mode.value === 'otp-login') {
      await auth.loginWithOtp(phone.value, otpCode.value, pin.value);
      await auth.fetchMe();
      await router.push(resolveRedirect());
    } else if (mode.value === 'register') {
      if (!acceptedPolicies.value) {
        errorMsg.value = 'Please accept the Terms of Service, Privacy Policy, and Risk Disclosures.';
        return;
      }
      await auth.register({
        phone: phone.value,
        ...(auth.otpEnabled ? { otp_code: otpCode.value } : {}),
        pin: pin.value,
        first_name: firstName.value,
        middle_name: middleName.value.trim() || undefined,
        last_name: lastName.value,
        recovery_email: recoveryEmail.value.trim() || undefined,
        consents: {
          tos_version: '2026.12.1',
          privacy_version: '2026.12.1',
          risk_disclosure_version: '2026.12.1',
        },
      });
      await auth.fetchMe();
      await router.push(resolveRedirect());
    } else {
      const res = await auth.recoverPin({
        phone: phone.value,
        otp_code: otpCode.value,
        new_pin: pin.value,
        recovery_email: recoveryEmail.value.trim() || undefined,
      });
      const cooldownMsg = res.recovery_cooldown_until
        ? ` Sensitive wallet changes enter cooling-off until ${new Date(res.recovery_cooldown_until).toLocaleString()}.`
        : '';
      switchMode('login');
      infoMsg.value = `${res.message}${cooldownMsg}`;
      otpCode.value = '';
      pin.value = '';
    }
  } catch (err) {
    applyApiError(err, 'Authentication request failed.');
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="auth-wrap">
    <div class="auth-brand">
      <svg class="brand-mark" viewBox="0 0 64 64" fill="none" aria-hidden="true">
            <rect width="64" height="64" rx="16" fill="#0B131B" />
            <rect x="2" y="2" width="60" height="60" rx="14" stroke="#1E3448" stroke-width="2" />
            <path
              d="M18 19L32 47L46 19"
              stroke="#10B981"
              stroke-width="5.5"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
            <circle cx="32" cy="19" r="3.5" fill="#F59E0B" />
          </svg>
          <div>
            <span class="brand-name">Venance</span>
          </div>
    </div>

    <div class="glass-card auth-card stack">
      <div>
        <h1 style="margin: 0 0 0.2rem; font-size: 1.45rem;">
          {{
            mode === 'login'
              ? 'Sign in'
              : mode === 'otp-login'
                ? 'OTP Sign in'
                : mode === 'register'
                  ? 'Create account'
                  : 'Reset PIN'
          }}
        </h1>
        <p class="small muted" style="margin: 0;">
          {{
            mode === 'register'
              ? 'Set up your phone number and 6-digit security PIN.'
              : mode === 'recover'
                ? 'Reset your security PIN via SMS verification.'
                : 'Enter your phone number and 6-digit PIN.'
          }}
        </p>
      </div>

      <div class="tabs" style="width: 100%; overflow-x: auto;">
        <button type="button" class="tab-btn" :class="{ active: mode === 'login' }" @click="switchMode('login')">
          PIN Login
        </button>
        <button
          v-if="auth.otpEnabled"
          type="button"
          class="tab-btn"
          :class="{ active: mode === 'otp-login' }"
          @click="switchMode('otp-login')"
        >
          OTP Login
        </button>
        <button type="button" class="tab-btn" :class="{ active: mode === 'register' }" @click="switchMode('register')">
          Register
        </button>
        <button
          v-if="auth.otpEnabled"
          type="button"
          class="tab-btn"
          :class="{ active: mode === 'recover' }"
          @click="switchMode('recover')"
        >
          Recover PIN
        </button>
      </div>

      <div v-if="lockoutSeconds > 0" class="alert alert-warning">
        Too many failed PIN attempts. Retry in <strong class="mono">{{ lockoutSeconds }}s</strong>
        <template v-if="auth.otpEnabled"> or switch to <strong>Recover PIN</strong></template>.
      </div>
      <div v-if="errorMsg" class="alert alert-error">{{ errorMsg }}</div>
      <div v-if="infoMsg" class="alert alert-success">{{ infoMsg }}</div>

      <form class="stack" @submit.prevent="handleSubmit">
        <div class="field">
          <label for="auth-phone">Nigerian Mobile Number</label>
          <div class="phone-row">
            <input
              id="auth-phone"
              v-model="phone"
              class="input mono"
              placeholder="+2348012345678 or 08012345678"
              required
            />
            <button
              v-if="auth.otpEnabled && mode !== 'login'"
              type="button"
              class="btn btn-secondary btn-sm"
              :disabled="otpBusy || otpCooldown > 0 || !phone.trim()"
              @click="sendOtp(mode === 'register' ? 'register' : mode === 'recover' ? 'recovery' : 'login')"
            >
              <Smartphone :size="14" />
              <span>{{ otpCooldown > 0 ? `${otpCooldown}s` : otpBusy ? 'Sending...' : 'Send OTP' }}</span>
            </button>
          </div>
          <span v-if="fieldError('phone')" class="field-err">{{ fieldError('phone') }}</span>
        </div>

        <div v-if="auth.otpEnabled && mode !== 'login'" class="field">
          <label for="auth-otp">6-Digit SMS Verification Code</label>
          <input id="auth-otp" v-model="otpCode" class="input mono" inputmode="numeric" maxlength="6" placeholder="123456" required />
          <span v-if="fieldError('otp_code')" class="field-err">{{ fieldError('otp_code') }}</span>
        </div>

        <template v-if="mode === 'register'">
          <div class="alert alert-warning small" style="padding: 0.55rem 0.75rem;">
            Use your legal name matching your Nigerian bank account and BVN/NIN for KYC payouts.
          </div>
          <div class="grid-3">
            <div class="field">
              <label for="auth-first">First Name</label>
              <input id="auth-first" v-model="firstName" class="input" required />
              <span v-if="fieldError('first_name')" class="field-err">{{ fieldError('first_name') }}</span>
            </div>
            <div class="field">
              <label for="auth-middle">Middle Name</label>
              <input id="auth-middle" v-model="middleName" class="input" placeholder="Optional" />
            </div>
            <div class="field">
              <label for="auth-last">Last Name</label>
              <input id="auth-last" v-model="lastName" class="input" required />
              <span v-if="fieldError('last_name')" class="field-err">{{ fieldError('last_name') }}</span>
            </div>
          </div>
        </template>

        <div v-if="mode === 'register' || mode === 'recover'" class="field">
          <label for="auth-email">Recovery Email {{ mode === 'register' ? '(Optional)' : '(If configured)' }}</label>
          <input id="auth-email" v-model="recoveryEmail" type="email" class="input" placeholder="you@example.com" />
          <span v-if="fieldError('recovery_email')" class="field-err">{{ fieldError('recovery_email') }}</span>
        </div>

        <div class="field">
          <label for="auth-pin">{{ mode === 'recover' ? 'New 6-Digit PIN' : '6-Digit PIN' }}</label>
          <div class="pin-row">
            <input
              id="auth-pin"
              v-model="pin"
              :type="showPin ? 'text' : 'password'"
              inputmode="numeric"
              maxlength="6"
              pattern="\d{6}"
              class="input mono"
              placeholder="••••••"
              required
            />
            <button type="button" class="btn btn-secondary btn-sm" @click="showPin = !showPin" :aria-label="showPin ? 'Hide PIN' : 'Show PIN'">
              <EyeOff v-if="showPin" :size="15" />
              <Eye v-else :size="15" />
            </button>
          </div>
          <span v-if="fieldError('pin') || fieldError('new_pin')" class="field-err">
            {{ fieldError('pin') || fieldError('new_pin') }}
          </span>
        </div>

        <label v-if="mode === 'register'" class="consent-row small muted">
          <input v-model="acceptedPolicies" type="checkbox" />
          <span>I accept the Terms of Service, Privacy Notice, and Risk Disclosures.</span>
        </label>

        <button type="submit" class="btn btn-primary" :disabled="busy || lockoutSeconds > 0">
          <KeyRound :size="16" />
          <span>{{ busy ? 'Please wait...' : mode === 'register' ? 'Create Account' : mode === 'recover' ? 'Reset PIN' : 'Sign In' }}</span>
        </button>
      </form>
    </div>
  </div>
</template>

<style scoped>
.auth-wrap {
  width: 100%;
  max-width: 460px;
  margin: 0 auto;
}

.auth-brand {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.55rem;
  margin-bottom: 1rem;
}

.auth-logo {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: linear-gradient(135deg, #10b981, #22d3ee);
  color: #03150e;
  font-weight: 800;
  display: grid;
  place-items: center;
  font-size: 1.05rem;
}

.brand-name {
  display: block;
  font-weight: 800;
  font-size: 0.98rem;
  line-height: 1.1;
}

.brand-mark {
  width: 34px;
  height: 34px;
  transition: transform 0.25s var(--ease-spring);
}

.brand:hover .brand-mark {
  transform: scale(1.06) rotate(-3deg);
}

.phone-row {
  display: flex;
  gap: 0.5rem;
}

.pin-row {
  display: flex;
  gap: 0.5rem;
  align-items: stretch;
}

.consent-row {
  display: flex;
  align-items: flex-start;
  gap: 0.5rem;
}

.field-err {
  color: var(--accent-rose);
  font-size: 0.78rem;
  font-weight: 600;
}

@media (max-width: 480px) {
  .phone-row {
    flex-direction: column;
  }
}
</style>
