<script setup lang="ts">
import { ref } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { ArrowLeft, KeyRound, ShieldCheck, Smartphone } from '@lucide/vue';
import { ApiError } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';

const auth = useAuthStore();
const router = useRouter();

const mode = ref<'login' | 'otp-login' | 'register' | 'recover'>('login');

const phone = ref('');
const pin = ref('');
const otpCode = ref('');
const firstName = ref('');
const lastName = ref('');
const recoveryEmail = ref('');
const acceptedPolicies = ref(true);

const busy = ref(false);
const errorMsg = ref('');
const infoMsg = ref('');

async function sendOtp(purpose: 'register' | 'login' | 'recovery'): Promise<void> {
  errorMsg.value = '';
  infoMsg.value = '';
  try {
    const res = await auth.requestOtp(phone.value, purpose);
    infoMsg.value = `${res.message} (Expires in ${res.expires_in_minutes} min)`;
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : err instanceof Error ? err.message : 'Unable to dispatch OTP.';
  }
}

async function handleSubmit(): Promise<void> {
  errorMsg.value = '';
  infoMsg.value = '';
  busy.value = true;

  try {
    if (mode.value === 'login') {
      await auth.login(phone.value, pin.value);
      await router.push('/');
    } else if (mode.value === 'otp-login') {
      await auth.loginWithOtp(phone.value, otpCode.value, pin.value);
      await router.push('/');
    } else if (mode.value === 'register') {
      if (!acceptedPolicies.value) {
        errorMsg.value = 'Please accept the Terms of Service, Privacy Policy, and Risk Disclosures.';
        return;
      }
      await auth.register({
        phone: phone.value,
        otp_code: otpCode.value,
        pin: pin.value,
        first_name: firstName.value,
        last_name: lastName.value,
        recovery_email: recoveryEmail.value || undefined,
        consents: {
          tos_version: '2026.12.1',
          privacy_version: '2026.12.1',
          risk_disclosure_version: '2026.12.1',
        },
      });
      await router.push('/');
    } else {
      const res = await auth.recoverPin({
        phone: phone.value,
        otp_code: otpCode.value,
        new_pin: pin.value,
        recovery_email: recoveryEmail.value || undefined,
      });
      infoMsg.value = res.message;
      mode.value = 'login';
      otpCode.value = '';
      pin.value = '';
    }
  } catch (err) {
    errorMsg.value = err instanceof ApiError ? err.firstDetail() : err instanceof Error ? err.message : 'Authentication request failed.';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="auth-wrap">
    <div style="margin-bottom: 0.75rem;">
      <RouterLink to="/" class="small muted" style="display: inline-flex; align-items: center; gap: 0.35rem;">
        <ArrowLeft :size="14" /> Back to Market Overview
      </RouterLink>
    </div>
    <div class="glass-card auth-card stack">
      <div class="row-between">
        <div>
          <span class="pill pill-emerald">Nigeria First • VeryChain Hub</span>
          <h1 style="margin: 0.55rem 0 0.2rem; font-size: 1.5rem;">
            {{
              mode === 'login'
                ? 'Welcome back to Venance'
                : mode === 'otp-login'
                  ? 'Sign in with Phone OTP'
                  : mode === 'register'
                    ? 'Create your Venance Account'
                    : 'Reset Account PIN'
            }}
          </h1>
          <p class="small muted" style="margin: 0;">
            Non-custodial read-only VeryChain wallet tracking with verified NGN rails.
          </p>
        </div>
      </div>

      <div class="tabs" style="width: 100%; overflow-x: auto;">
        <button type="button" class="tab-btn" :class="{ active: mode === 'login' }" @click="mode = 'login'">
          PIN Login
        </button>
        <button type="button" class="tab-btn" :class="{ active: mode === 'otp-login' }" @click="mode = 'otp-login'">
          OTP Login
        </button>
        <button type="button" class="tab-btn" :class="{ active: mode === 'register' }" @click="mode = 'register'">
          Register
        </button>
        <button type="button" class="tab-btn" :class="{ active: mode === 'recover' }" @click="mode = 'recover'">
          Recover PIN
        </button>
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
              v-if="mode !== 'login'"
              type="button"
              class="btn btn-secondary btn-sm"
              @click="sendOtp(mode === 'register' ? 'register' : mode === 'recover' ? 'recovery' : 'login')"
            >
              <Smartphone :size="14" />
              <span>Send OTP</span>
            </button>
          </div>
        </div>

        <div v-if="mode !== 'login'" class="field">
          <label for="auth-otp">6-Digit SMS Verification Code</label>
          <input id="auth-otp" v-model="otpCode" class="input mono" maxlength="6" placeholder="123456" required />
        </div>

        <div v-if="mode === 'register'" class="grid-2">
          <div class="field">
            <label for="auth-first">First Name (matches BVN/bank)</label>
            <input id="auth-first" v-model="firstName" class="input" required />
          </div>
          <div class="field">
            <label for="auth-last">Last Name</label>
            <input id="auth-last" v-model="lastName" class="input" required />
          </div>
        </div>

        <div v-if="mode === 'register' || mode === 'recover'" class="field">
          <label for="auth-email">Recovery Email {{ mode === 'register' ? '(Optional)' : '(If configured)' }}</label>
          <input id="auth-email" v-model="recoveryEmail" type="email" class="input" placeholder="you@example.com" />
        </div>

        <div class="field">
          <label for="auth-pin">{{ mode === 'recover' ? 'New 6-Digit Security PIN' : '6-Digit Security PIN' }}</label>
          <input
            id="auth-pin"
            v-model="pin"
            type="password"
            inputmode="numeric"
            maxlength="6"
            class="input mono"
            placeholder="••••••"
            required
          />
        </div>

        <label v-if="mode === 'register'" class="consent-row small muted">
          <input v-model="acceptedPolicies" type="checkbox" />
          <span>I accept Venance Terms of Service, Privacy Notice, and Digital Asset Risk Disclosures (v2026.12.1).</span>
        </label>

        <button type="submit" class="btn btn-primary" :disabled="busy">
          <KeyRound :size="16" />
          <span>{{ busy ? 'Processing...' : mode === 'register' ? 'Create Account' : mode === 'recover' ? 'Reset PIN' : 'Sign In' }}</span>
        </button>
      </form>

      <div class="small muted row-between" style="border-top: 1px solid var(--border-subtle); padding-top: 0.75rem;">
        <span style="display: inline-flex; align-items: center; gap: 0.35rem;">
          <ShieldCheck :size="14" /> Protected by per-phone PIN lockout &amp; SMS DND OTP
        </span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.auth-wrap {
  max-width: 540px;
  margin: 1.5rem auto;
}

.phone-row {
  display: flex;
  gap: 0.5rem;
}

.consent-row {
  display: flex;
  align-items: flex-start;
  gap: 0.5rem;
}
</style>
