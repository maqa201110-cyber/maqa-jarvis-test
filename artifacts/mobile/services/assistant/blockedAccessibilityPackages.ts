/**
 * Packages denied to Jarvis screen reading and accessibility actions.
 * Keep the mirrored BLOCKED_PACKAGES set in modules/jarvis-accessibility/android/.../JarvisAccessibilityService.kt in sync.
 */
export const BLOCKED_ACCESSIBILITY_PACKAGES = [
  'com.google.android.apps.walletnfcrel', 'com.google.android.gms', 'com.paypal.android.p2pmobile',
  'com.squareup.cash', 'com.venmo', 'com.stripe.android.dashboard', 'com.binance.dev',
  'com.pozitron.iscep', 'com.ykb.android', 'com.garanti.cepsubesi',
  'com.akbank.android.apps.akbank_direkt', 'com.ziraat.ziraatmobil', 'com.vakifbank.mobile',
  'com.denizbank.mobildeniz', 'com.halkbank.mobil', 'com.qnbfinansbank.mobilebanking',
  'com.ingbanktr.ingmobil', 'com.kuveytturk.mobil', 'com.enpara', 'com.coinbase.android',
  'com.okinc.okex.gp', 'com.samsung.android.spay', 'com.android.vending',
  'com.google.android.apps.authenticator2', 'com.authy.authy', 'com.lastpass.lpandroid',
  'com.x8bit.bitwarden', 'com.onepassword.android', 'com.agilebits.onepassword',
  'com.dashlane', 'com.nordpass.android', 'com.kaspersky.passwordmanager', 'com.microsoft.wallet',
] as const;
