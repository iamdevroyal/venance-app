import { createRouter, createWebHistory } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import DashboardView from '@/views/DashboardView.vue';
import AuthView from '@/views/AuthView.vue';
import WalletsAndKycView from '@/views/WalletsAndKycView.vue';
import P2PMarketView from '@/views/P2PMarketView.vue';
import OrderDetailView from '@/views/OrderDetailView.vue';
import SwapsView from '@/views/SwapsView.vue';
import StoreView from '@/views/StoreView.vue';
import EarnLoansView from '@/views/EarnLoansView.vue';
import ProfileView from '@/views/ProfileView.vue';

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'dashboard', component: DashboardView, meta: { requiresAuth: true } },
    { path: '/auth', name: 'auth', component: AuthView, meta: { hideChrome: true } },
    { path: '/p2p', name: 'p2p', component: P2PMarketView },
    { path: '/store', name: 'store', component: StoreView },
    { path: '/earn', name: 'earn', component: EarnLoansView },
    { path: '/wallet', name: 'wallet', component: WalletsAndKycView, meta: { requiresAuth: true } },
    { path: '/profile', name: 'profile', component: ProfileView, meta: { requiresAuth: true } },
    { path: '/p2p/orders/:id', name: 'p2p-order', component: OrderDetailView, meta: { requiresAuth: true } },
    { path: '/swaps', name: 'swaps', component: SwapsView, meta: { requiresAuth: true } },
  ],
});

router.beforeEach(async (to) => {
  const auth = useAuthStore();
  if (!auth.hydrated && auth.token) {
    await auth.hydrateSession();
  }
  if (to.meta.requiresAuth && !auth.isAuthenticated) {
    return {
      name: 'auth',
      query: to.fullPath && to.fullPath !== '/' ? { redirect: to.fullPath } : undefined,
    };
  }
  if (to.name === 'auth' && auth.isAuthenticated) {
    const rawRedirect = typeof to.query.redirect === 'string' ? to.query.redirect : '';
    if (rawRedirect.startsWith('/') && !rawRedirect.startsWith('//')) {
      return rawRedirect;
    }
    return { name: 'dashboard' };
  }
  return true;
});

export default router;
