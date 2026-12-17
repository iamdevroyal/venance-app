const WEI_DECIMALS = 18;
const WEI_BASE = 10n ** 18n;

export function normalizeIntegerString(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '0';
  const str = String(value).trim();
  if (!str) return '0';
  const intPart = str.includes('.') ? str.split('.')[0] ?? '0' : str;
  const clean = intPart.replace(/[^\d]/g, '');
  return clean === '' ? '0' : clean;
}

/**
 * Exact BigInt formatting of wei -> VERY without binary floating point rounding.
 */
export function formatWeiToVery(weiInput: string | number | null | undefined, maxDecimals = 4): string {
  const clean = normalizeIntegerString(weiInput);
  const wei = BigInt(clean);
  const whole = wei / WEI_BASE;
  const frac = wei % WEI_BASE;

  if (frac === 0n || maxDecimals <= 0) {
    return whole.toLocaleString('en-US');
  }

  const paddedFrac = frac.toString().padStart(WEI_DECIMALS, '0').slice(0, maxDecimals).replace(/0+$/, '');
  if (!paddedFrac) {
    return whole.toLocaleString('en-US');
  }

  return `${whole.toLocaleString('en-US')}.${paddedFrac}`;
}

export function formatExactVeryForCopy(weiInput: string | number | null | undefined): string {
  const clean = normalizeIntegerString(weiInput);
  const wei = BigInt(clean);
  const whole = wei / WEI_BASE;
  const frac = wei % WEI_BASE;
  if (frac === 0n) return whole.toString();
  const padded = frac.toString().padStart(WEI_DECIMALS, '0').replace(/0+$/, '');
  return padded ? `${whole.toString()}.${padded}` : whole.toString();
}

/**
 * Compact headline display for VERY wei so tiny dust balances (e.g. 1 wei = 0.000000000000000001)
 * never overflow dashboard summary cards.
 */
export function formatWeiSummary(weiInput: string | number | null | undefined): string {
  const clean = normalizeIntegerString(weiInput);
  const wei = BigInt(clean);
  if (wei === 0n) return '0';
  if (wei < 1_000_000_000_000n) return '< 0.000001';
  return formatWeiToVery(clean, 6);
}

/**
 * Parse decimal VERY string (e.g. "12.5") into exact 18-decimal wei string.
 */
export function parseVeryToWei(veryInput: string): string {
  const clean = veryInput.trim();
  if (!/^\d+(\.\d{1,18})?$/.test(clean)) {
    throw new Error('Enter a valid VERY amount (up to 18 decimal places).');
  }

  const [wholeStr, fracStr = ''] = clean.split('.');
  const paddedFrac = fracStr.padEnd(WEI_DECIMALS, '0');
  const wei = BigInt(wholeStr || '0') * WEI_BASE + BigInt(paddedFrac || '0');
  return wei.toString();
}

/**
 * Exact BigInt formatting of kobo -> NGN currency display (e.g. "₦15,250.00").
 */
export function formatKoboToNgn(koboInput: number | string | null | undefined): string {
  if (koboInput === null || koboInput === undefined) return '₦0.00';
  const clean = normalizeIntegerString(koboInput);
  const kobo = BigInt(clean);
  const naira = kobo / 100n;
  const rem = kobo % 100n;
  return `₦${naira.toLocaleString('en-US')}.${rem.toString().padStart(2, '0')}`;
}

/**
 * Parse NGN naira string (e.g. "1500.50") into integer kobo.
 */
export function parseNgnToKobo(ngnInput: string): number {
  const clean = ngnInput.trim().replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) {
    throw new Error('Enter a valid NGN amount (up to 2 decimal places).');
  }

  const [wholeStr, fracStr = ''] = clean.split('.');
  const paddedFrac = fracStr.padEnd(2, '0');
  return Number(BigInt(wholeStr || '0') * 100n + BigInt(paddedFrac || '0'));
}

export function truncateAddress(address: string | null | undefined, prefix = 6, suffix = 4): string {
  if (!address) return '—';
  if (address.length <= prefix + suffix + 3) return address;
  return `${address.slice(0, prefix)}...${address.slice(-suffix)}`;
}

export function formatIsoDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-NG', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function newIdempotencyKey(prefix = 'web'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}
