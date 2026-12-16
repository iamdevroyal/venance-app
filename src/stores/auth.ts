import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { apiRequest, configureApiClient } from '@/lib/api';

export interface CustomerProfile {
  first_name: string;
  middle_name: string | null;
  last_name: string;
  date_of_birth?: string | null;
  country_code: string;
}

export interface CustomerUser {
  id: number;
  phone: string;
  recovery_email: string | null;
  status: string;
  kyc_tier: number;
  phone_verified_at: string | null;
  profile: CustomerProfile | null;
}

export interface PolicyConsentItem {
  policy_type: string;
  policy_version: string;
  accepted_at: string | null;
}

export interface KycCaseItem {
  id: number;
  target_tier: number;
  status: string;
  review_notes: string | null;
  reviewed_at: string | null;
  created_at: string;
}

const TOKEN_KEY = 'venance_customer_token';
const USER_KEY = 'venance_customer_user';

export const useAuthStore = defineStore('auth', () => {
  const token = ref<string | null>(localStorage.getItem(TOKEN_KEY));
  const storedUser = localStorage.getItem(USER_KEY);
  const user = ref<CustomerUser | null>(storedUser ? (JSON.parse(storedUser) as CustomerUser) : null);
  const consents = ref<PolicyConsentItem[]>([]);
  const kycCases = ref<KycCaseItem[]>([]);
  const loading = ref(false);
  const hydrated = ref(false);
  const otpEnabled = ref(false);
  const authConfigLoaded = ref(false);
  const walletCooldownHours = ref(4);

  const isAuthenticated = computed(() => Boolean(token.value && user.value));
  const displayName = computed(() => {
    if (!user.value) return 'Guest';
    const p = user.value.profile;
    return p ? `${p.first_name} ${p.last_name}`.trim() : user.value.phone;
  });

  function setSession(nextToken: string, nextUser: CustomerUser): void {
    token.value = nextToken;
    user.value = nextUser;
    hydrated.value = true;
    localStorage.setItem(TOKEN_KEY, nextToken);
    localStorage.setItem(USER_KEY, JSON.stringify(nextUser));
  }

  function clearSession(): void {
    token.value = null;
    user.value = null;
    consents.value = [];
    kycCases.value = [];
    hydrated.value = true;
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  }

  configureApiClient(
    () => token.value,
    () => clearSession(),
  );

  async function fetchAuthConfig(): Promise<void> {
    try {
      const cfg = await apiRequest<{
        otp_enabled: boolean;
        wallet_change_cooldown_hours?: number;
      }>('/auth/config', { auth: false });
      otpEnabled.value = Boolean(cfg.otp_enabled);
      if (typeof cfg.wallet_change_cooldown_hours === 'number') {
        walletCooldownHours.value = cfg.wallet_change_cooldown_hours;
      }
    } catch {
      otpEnabled.value = false;
    } finally {
      authConfigLoaded.value = true;
    }
  }

  async function requestOtp(phone: string, purpose: 'register' | 'login' | 'recovery'): Promise<{ message: string; expires_in_minutes: number }> {
    return apiRequest('/auth/otp/request', {
      method: 'POST',
      auth: false,
      body: { phone, purpose },
    });
  }

  async function register(payload: {
    phone: string;
    otp_code?: string;
    pin: string;
    first_name: string;
    middle_name?: string;
    last_name: string;
    recovery_email?: string;
    consents: {
      tos_version: string;
      privacy_version: string;
      risk_disclosure_version: string;
    };
  }): Promise<void> {
    loading.value = true;
    try {
      const res = await apiRequest<{ token: string; user: CustomerUser }>('/auth/register', {
        method: 'POST',
        auth: false,
        body: payload,
      });
      setSession(res.token, res.user);
    } finally {
      loading.value = false;
    }
  }

  async function login(phone: string, pin: string): Promise<void> {
    loading.value = true;
    try {
      const res = await apiRequest<{ token: string; user: CustomerUser }>('/auth/login', {
        method: 'POST',
        auth: false,
        body: { phone, pin },
      });
      setSession(res.token, res.user);
    } finally {
      loading.value = false;
    }
  }

  async function loginWithOtp(phone: string, otp_code: string, pin: string): Promise<void> {
    loading.value = true;
    try {
      const res = await apiRequest<{ token: string; user: CustomerUser }>('/auth/login-otp', {
        method: 'POST',
        auth: false,
        body: { phone, otp_code, pin },
      });
      setSession(res.token, res.user);
    } finally {
      loading.value = false;
    }
  }

  async function recoverPin(payload: {
    phone: string;
    otp_code: string;
    new_pin: string;
    recovery_email?: string;
  }): Promise<{ message: string; recovery_cooldown_until: string | null }> {
    const res = await apiRequest<{ message: string; recovery_cooldown_until: string | null }>('/auth/recover-pin', {
      method: 'POST',
      auth: false,
      body: payload,
    });
    clearSession();
    return res;
  }

  async function hydrateSession(): Promise<void> {
    if (!token.value) {
      hydrated.value = true;
      return;
    }
    try {
      await fetchMe();
    } catch {
      // 401 is handled by configureApiClient -> clearSession(); preserve state on transient network failure.
    } finally {
      hydrated.value = true;
    }
  }

  async function fetchMe(): Promise<void> {
    if (!token.value) return;
    const res = await apiRequest<{ user: CustomerUser; consents: PolicyConsentItem[] }>('/me');
    user.value = res.user;
    consents.value = res.consents;
    localStorage.setItem(USER_KEY, JSON.stringify(res.user));
  }

  async function fetchKyc(): Promise<void> {
    if (!token.value) return;
    const res = await apiRequest<{ kyc_tier: number; cases: KycCaseItem[] }>('/kyc');
    kycCases.value = res.cases;
    if (user.value) {
      user.value = { ...user.value, kyc_tier: res.kyc_tier };
      localStorage.setItem(USER_KEY, JSON.stringify(user.value));
    }
  }

  async function submitKyc(payload: {
    target_tier: 1 | 2 | 3;
    id_type: 'bvn' | 'nin';
    id_number: string;
    date_of_birth?: string;
  }): Promise<KycCaseItem> {
    const res = await apiRequest<{ kyc_case: KycCaseItem }>('/kyc', {
      method: 'POST',
      body: payload,
    });
    await fetchKyc();
    return res.kyc_case;
  }

  async function updateProfile(payload: {
    first_name: string;
    middle_name?: string | null;
    last_name: string;
    recovery_email?: string | null;
    date_of_birth?: string | null;
  }): Promise<CustomerUser> {
    const res = await apiRequest<{ message: string; user: CustomerUser }>('/me', {
      method: 'PATCH',
      body: payload,
    });
    user.value = res.user;
    localStorage.setItem(USER_KEY, JSON.stringify(res.user));
    return res.user;
  }

  async function updatePin(payload: { current_pin: string; new_pin: string }): Promise<string> {
    const res = await apiRequest<{ message: string }>('/me/pin', {
      method: 'POST',
      body: payload,
    });
    return res.message;
  }

  async function logout(): Promise<void> {
    try {
      if (token.value) {
        await apiRequest('/auth/logout', { method: 'POST' });
      }
    } catch {
      // Ignore network error on token revocation; always clear local session.
    } finally {
      clearSession();
    }
  }

  return {
    token,
    user,
    consents,
    kycCases,
    loading,
    hydrated,
    otpEnabled,
    authConfigLoaded,
    walletCooldownHours,
    isAuthenticated,
    displayName,
    fetchAuthConfig,
    requestOtp,
    register,
    login,
    loginWithOtp,
    recoverPin,
    fetchMe,
    hydrateSession,
    updateProfile,
    updatePin,
    fetchKyc,
    submitKyc,
    logout,
    clearSession,
  };
});
