<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import {
  ArrowLeftRight,
  Landmark,
  LayoutDashboard,
  LogIn,
  LogOut,
  Repeat,
  ShieldCheck,
  ShoppingBag,
  UserCircle2,
  Wallet,
} from '@lucide/vue';
import { useAuthStore } from '@/stores/auth';
import { apiRequest } from '@/lib/api';
import { formatKoboToNgn } from '@/lib/formatters';

const auth = useAuthStore();
const route = useRoute();
const router = useRouter();

const tickerMedian = ref<number | null>(null);
const tickerConfidence = ref<string>('insufficient');

const navItems = computed(() => [
  { to: '/', label: 'Overview', icon: LayoutDashboard },
  { to: '/p2p', label: 'P2P', icon: Repeat },
  { to: '/swaps', label: 'Swaps', icon: ArrowLeftRight },
  { to: '/store', label: 'Store', icon: ShoppingBag },
  { to: '/earn', label: 'Earn & Loans', icon: Landmark },
  { to: '/wallet', label: 'Wallet & KYC', icon: Wallet },
  { to: '/profile', label: 'Profile', icon: UserCircle2 },
]);

onMounted(async () => {
  try {
    const snap = await apiRequest<{ median_price_kobo: number | null; confidence_level: string }>(
      '/market/indicators?window=24h',
      { auth: false },
    );
    tickerMedian.value = snap.median_price_kobo;
    tickerConfidence.value = snap.confidence_level;
  } catch {
    // Non-blocking ticker fetch
  }
});

async function handleLogout(): Promise<void> {
  await auth.logout();
  await router.push('/auth');
}
</script>

<template>
  <div v-if="route.meta.hideChrome" class="auth-only-shell">
    <slot />
  </div>

  <div v-else class="shell">
    <!-- Detached Glassmorphic Top Header -->
    <header class="top-header-wrap">
      <div class="top-header">
        <RouterLink to="/" class="brand" aria-label="Venance Home" title="Venance">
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
        </RouterLink>

        <div class="header-right">
          <div class="pill pill-cyan ticker-pill" title="24h Market Median">
            <span>VERY/NGN:</span>
            <strong class="mono">{{ tickerMedian ? formatKoboToNgn(tickerMedian) : 'No trades' }}</strong>
          </div>

          <template v-if="auth.isAuthenticated">
            <RouterLink to="/profile" class="pill pill-emerald">
              <ShieldCheck :size="14" />
              <span>KYC Tier {{ auth.user?.kyc_tier ?? 0 }}</span>
            </RouterLink>
            <button type="button" class="btn btn-secondary btn-sm" @click="handleLogout">
              <LogOut :size="14" />
              <span class="hide-xs">Sign Out</span>
            </button>
          </template>
          <template v-else>
            <RouterLink to="/auth" class="btn btn-primary btn-sm">
              <LogIn :size="14" />
              <span>Sign In</span>
            </RouterLink>
          </template>
        </div>
      </div>
    </header>

    <div class="workspace">
      <!-- Desktop Side Rail -->
      <aside class="side-rail">
        <nav class="rail-nav" aria-label="Main navigation">
          <RouterLink
            v-for="item in navItems"
            :key="item.to"
            :to="item.to"
            class="rail-link"
            :class="{ active: item.to === '/' ? route.path === '/' : route.path.startsWith(item.to) }"
          >
            <component :is="item.icon" :size="18" />
            <span>{{ item.label }}</span>
          </RouterLink>
        </nav>

        <div class="rail-footer glass-card">
          <div class="small muted">VeryChain • <span class="mono">4613</span></div>
        </div>
      </aside>

      <!-- Main Route View -->
      <main class="main-content">
        <slot />
      </main>
    </div>

    <!-- Mobile Bottom Glass Navigation -->
    <nav class="mobile-dock" aria-label="Mobile navigation">
      <RouterLink
        v-for="item in navItems"
        :key="item.to"
        :to="item.to"
        class="dock-link"
        :class="{ active: item.to === '/' ? route.path === '/' : route.path.startsWith(item.to) }"
      >
        <component :is="item.icon" :size="19" />
        <span>{{ item.label === 'Earn & Loans' ? 'Earn' : item.label === 'Wallet & KYC' ? 'Wallet' : item.label }}</span>
      </RouterLink>
    </nav>
  </div>
</template>

<style scoped>
.auth-only-shell {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1.5rem 1rem;
}

.shell {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  padding-bottom: calc(5.5rem + env(safe-area-inset-bottom, 0px));
}

.top-header-wrap {
  position: sticky;
  top: 0.75rem;
  z-index: 40;
  padding: 0 1rem;
  max-width: 1320px;
  width: 100%;
  margin: 0.75rem auto 0;
}

.top-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.65rem 1rem;
  border-radius: 999px;
  background: var(--bg-glass-strong);
  backdrop-filter: blur(22px);
  -webkit-backdrop-filter: blur(22px);
  border: 1px solid var(--border-subtle);
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.45), inset 0 1px 0 var(--border-specular);
}

.brand {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.brand-badge {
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

.brand-sub {
  display: block;
  font-size: 0.68rem;
  color: var(--text-muted);
}

.header-right {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 0.5rem;
  flex-wrap: nowrap;
  min-width: 0;
}

.workspace {
  max-width: 1320px;
  width: 100%;
  margin: 1.25rem auto 0;
  padding: 0 1rem;
  display: grid;
  grid-template-columns: 230px minmax(0, 1fr);
  gap: 1.25rem;
  align-items: start;
}

.side-rail {
  position: sticky;
  top: 5.5rem;
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.rail-nav {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  background: var(--bg-glass);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-lg);
  padding: 0.6rem;
}

.rail-link {
  display: flex;
  align-items: center;
  gap: 0.7rem;
  padding: 0.68rem 0.85rem;
  border-radius: 12px;
  font-weight: 600;
  font-size: 0.88rem;
  color: var(--text-secondary);
  transition: background 0.2s, color 0.2s;
}

.rail-link:hover {
  color: var(--text-primary);
  background: rgba(148, 163, 184, 0.08);
}

.rail-link.active {
  background: var(--accent-emerald-soft);
  color: var(--accent-emerald-bright);
  border: 1px solid var(--accent-emerald-border);
}

.rail-footer {
  padding: 0.85rem;
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.main-content {
  min-width: 0;
}

.mobile-dock {
  display: none;
}

@media (max-width: 960px) {
  .workspace {
    grid-template-columns: 1fr;
  }

  .side-rail {
    display: none;
  }

  .mobile-dock {
    position: fixed;
    left: 0.6rem;
    right: 0.6rem;
    bottom: 0.6rem;
    z-index: 50;
    display: flex;
    overflow-x: auto;
    scrollbar-width: none;
    gap: 0.25rem;
    padding: 0.42rem 0.42rem calc(0.42rem + env(safe-area-inset-bottom, 0px));
    border-radius: 20px;
    background: var(--bg-glass-strong);
    backdrop-filter: blur(22px);
    -webkit-backdrop-filter: blur(22px);
    border: 1px solid var(--border-subtle);
    box-shadow: 0 18px 40px rgba(0, 0, 0, 0.55);
  }

  .mobile-dock::-webkit-scrollbar {
    display: none;
  }

  .dock-link {
    flex: 1 0 56px;
    min-width: 56px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.18rem;
    padding: 0.38rem 0.15rem;
    font-size: 0.65rem;
    font-weight: 600;
    color: var(--text-secondary);
    border-radius: 12px;
  }

  .dock-link span {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dock-link.active {
    color: var(--accent-emerald-bright);
    background: var(--accent-emerald-soft);
  }
}

@media (max-width: 640px) {
  .top-header-wrap {
    top: 0.45rem;
    padding: 0 0.65rem;
    margin-top: 0.5rem;
  }

  .top-header {
    padding: 0.5rem 0.75rem;
    border-radius: 20px;
    gap: 0.5rem;
  }

  .ticker-pill {
    display: none;
  }

  .workspace {
    margin-top: 0.85rem;
    padding: 0 0.65rem;
    gap: 0.85rem;
  }
}

@media (max-width: 560px) {
  .hide-xs {
    display: none;
  }
}
</style>
