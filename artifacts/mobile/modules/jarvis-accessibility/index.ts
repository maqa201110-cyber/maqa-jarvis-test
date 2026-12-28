import { requireOptionalNativeModule } from 'expo-modules-core';

type AccessibilityStubResult = {
  implemented: false;
  operation: string;
  message: string;
};

type NativeAccessibilityModule = {
  isServiceEnabled: () => boolean;
  openAccessibilitySettings: () => void;
  openAppDetails: () => void;
  readScreen: () => AccessibilityStubResult;
  performAction: (action: string) => AccessibilityStubResult;
  tapByText: (text: string) => AccessibilityStubResult;
  typeText: (text: string) => AccessibilityStubResult;
  takeScreenshot: () => AccessibilityStubResult;
};

const nativeModule = requireOptionalNativeModule<NativeAccessibilityModule>(
  'JarvisAccessibility'
);

const unavailable = (operation: string): AccessibilityStubResult => ({
  implemented: false,
  operation,
  message: nativeModule
    ? 'Bu özellik E1 iskeletinde henüz uygulanmadı; sonraki aşamada eklenecek.'
    : 'Native erişilebilirlik modülü bulunamadı. Android native derleme gerekir.',
});

/** Returns false safely when the native module is unavailable (for example, in Expo Go). */
export function isServiceEnabled(): boolean {
  try {
    return nativeModule?.isServiceEnabled() ?? false;
  } catch {
    return false;
  }
}

/** Opens Android's Accessibility settings. Does nothing if native code is unavailable. */
export function openAccessibilitySettings(): void {
  try {
    nativeModule?.openAccessibilitySettings();
  } catch {
    // Safe no-op when the native module or Android activity is unavailable.
  }
}

/** Opens this app's Android application-details page. */
export function openAppDetails(): void {
  try {
    nativeModule?.openAppDetails();
  } catch {
    // Safe no-op when the native module or Android activity is unavailable.
  }
}

// E1 only defines the bridge. Screen reading and actions are intentionally deferred to E3/E4.
export function readScreen(): AccessibilityStubResult {
  try {
    return nativeModule?.readScreen() ?? unavailable('readScreen');
  } catch {
    return unavailable('readScreen');
  }
}

export function performAction(action: string): AccessibilityStubResult {
  try {
    return nativeModule?.performAction(action) ?? unavailable('performAction');
  } catch {
    return unavailable('performAction');
  }
}

export function tapByText(text: string): AccessibilityStubResult {
  try {
    return nativeModule?.tapByText(text) ?? unavailable('tapByText');
  } catch {
    return unavailable('tapByText');
  }
}

export function typeText(text: string): AccessibilityStubResult {
  try {
    return nativeModule?.typeText(text) ?? unavailable('typeText');
  } catch {
    return unavailable('typeText');
  }
}

export function takeScreenshot(): AccessibilityStubResult {
  try {
    return nativeModule?.takeScreenshot() ?? unavailable('takeScreenshot');
  } catch {
    return unavailable('takeScreenshot');
  }
}
