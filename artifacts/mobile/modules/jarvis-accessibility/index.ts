import { requireOptionalNativeModule } from 'expo-modules-core';

export type AccessibilityResult = {
  implemented: boolean;
  operation: string;
  message: string;
  text?: string;
  path?: string;
  blocked?: boolean;
  reason?: string;
};
type NativeAccessibilityModule = {
  isServiceEnabled: () => boolean;
  openAccessibilitySettings: () => void;
  openAppDetails: () => void;
  readScreen: () => AccessibilityResult;
  performAction: (action: string) => AccessibilityResult;
  tapByText: (text: string) => AccessibilityResult;
  typeText: (text: string) => AccessibilityResult;
  takeScreenshot: () => Promise<AccessibilityResult>;
};
const nativeModule = requireOptionalNativeModule<NativeAccessibilityModule>('JarvisAccessibility');
const unavailable = (operation: string): AccessibilityResult => ({
  implemented: false, operation,
  message: nativeModule ? 'Erişilebilirlik hizmeti bağlı değil.' : 'Native derleme gerekir.',
});
export function isNativeModuleAvailable(): boolean { return Boolean(nativeModule); }
export function isServiceEnabled(): boolean { try { return nativeModule?.isServiceEnabled() ?? false; } catch { return false; } }
export function openAccessibilitySettings(): void { try { nativeModule?.openAccessibilitySettings(); } catch {} }
export function openAppDetails(): void { try { nativeModule?.openAppDetails(); } catch {} }
export function readScreen(): AccessibilityResult { try { return nativeModule?.readScreen() ?? unavailable('readScreen'); } catch { return unavailable('readScreen'); } }
export function performAction(action: string): AccessibilityResult { try { return nativeModule?.performAction(action) ?? unavailable('performAction'); } catch { return unavailable('performAction'); } }
export function tapByText(text: string): AccessibilityResult { try { return nativeModule?.tapByText(text) ?? unavailable('tapByText'); } catch { return unavailable('tapByText'); } }
export function typeText(text: string): AccessibilityResult { try { return nativeModule?.typeText(text) ?? unavailable('typeText'); } catch { return unavailable('typeText'); } }
export async function takeScreenshot(): Promise<AccessibilityResult> { try { return nativeModule ? await nativeModule.takeScreenshot() : unavailable('takeScreenshot'); } catch { return unavailable('takeScreenshot'); } }
