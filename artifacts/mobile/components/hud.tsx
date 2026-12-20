import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { Ionicons } from '@expo/vector-icons';
import type { ComponentProps, ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, Line, Pattern, RadialGradient, Rect, Stop } from 'react-native-svg';
import { useColors } from '@/hooks/useColors';

type Palette = ReturnType<typeof useColors>;
type IconName = ComponentProps<typeof Ionicons>['name'];

export type HudTone = 'cyan' | 'danger' | 'success' | 'warning' | 'muted';

export function withAlpha(hex: string, alpha: number): string {
  const value = hex.replace('#', '');
  if (value.length !== 6) return hex;
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return hex;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function toneColor(tone: HudTone, colors: Palette): string {
  switch (tone) {
    case 'danger':
      return colors.destructive;
    case 'success':
      return colors.success;
    case 'warning':
      return colors.warning;
    case 'muted':
      return colors.mutedForeground;
    default:
      return colors.cyan;
  }
}

/** Ekranın arkasındaki ince ızgara ve üstteki hafif parıltı. */
export function HudBackdrop() {
  const colors = useColors();
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg width="100%" height="100%">
        <Defs>
          <Pattern id="hudGrid" width="34" height="34" patternUnits="userSpaceOnUse">
            <Line x1="0" y1="0" x2="0" y2="34" stroke={withAlpha(colors.cyan, 0.05)} strokeWidth="1" />
            <Line x1="0" y1="0" x2="34" y2="0" stroke={withAlpha(colors.cyan, 0.05)} strokeWidth="1" />
          </Pattern>
          <RadialGradient id="hudGlow" cx="50%" cy="30%" rx="75%" ry="42%" fx="50%" fy="30%">
            <Stop offset="0" stopColor={colors.cyan} stopOpacity="0.13" />
            <Stop offset="1" stopColor={colors.cyan} stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#hudGrid)" />
        <Rect width="100%" height="100%" fill="url(#hudGlow)" />
      </Svg>
    </View>
  );
}

function Corner({ position, color, size }: { position: 'tl' | 'tr' | 'bl' | 'br'; color: string; size: number }) {
  const base = { position: 'absolute', width: size, height: size, borderColor: color } as const;
  const placement = {
    tl: { top: -1, left: -1, borderTopWidth: 2, borderLeftWidth: 2 },
    tr: { top: -1, right: -1, borderTopWidth: 2, borderRightWidth: 2 },
    bl: { bottom: -1, left: -1, borderBottomWidth: 2, borderLeftWidth: 2 },
    br: { bottom: -1, right: -1, borderBottomWidth: 2, borderRightWidth: 2 },
  } as const;
  return <View pointerEvents="none" style={[base, placement[position]]} />;
}

/** Köşeleri parlayan HUD çerçevesi. */
export function HudFrame({
  children,
  tone = 'cyan',
  glow = false,
  style,
  contentStyle,
}: {
  children?: ReactNode;
  tone?: HudTone;
  glow?: boolean;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
}) {
  const colors = useColors();
  const tint = toneColor(tone, colors);
  return (
    <View
      style={[
        {
          borderWidth: 1,
          borderColor: withAlpha(tint, glow ? 0.6 : 0.26),
          backgroundColor: withAlpha(colors.card, 0.8),
          borderRadius: 3,
        },
        glow && { shadowColor: tint, shadowOpacity: 0.6, shadowRadius: 10, shadowOffset: { width: 0, height: 0 }, elevation: 7 },
        style,
      ]}
    >
      <Corner position="tl" color={withAlpha(tint, 0.95)} size={9} />
      <Corner position="tr" color={withAlpha(tint, 0.95)} size={9} />
      <Corner position="bl" color={withAlpha(tint, 0.95)} size={9} />
      <Corner position="br" color={withAlpha(tint, 0.95)} size={9} />
      <View style={contentStyle}>{children}</View>
    </View>
  );
}

export function BrandLogo({ size = 44 }: { size?: number }) {
  const colors = useColors();
  const tint = colors.cyan;
  const ticks = Array.from({ length: 28 }, (_, index) => {
    const angle = (index / 28) * Math.PI * 2;
    const long = index % 4 === 0;
    const outer = 21.5;
    const inner = long ? 17.5 : 19.2;
    return (
      <Line
        key={index}
        x1={24 + Math.cos(angle) * outer}
        y1={24 + Math.sin(angle) * outer}
        x2={24 + Math.cos(angle) * inner}
        y2={24 + Math.sin(angle) * inner}
        stroke={tint}
        strokeOpacity={long ? 0.95 : 0.45}
        strokeWidth="1"
      />
    );
  });
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48">
      <Circle cx="24" cy="24" r="23" fill={withAlpha(colors.card, 0.9)} stroke={tint} strokeOpacity="0.45" strokeWidth="1" />
      {ticks}
      <Circle cx="24" cy="24" r="13" fill="none" stroke={tint} strokeOpacity="0.8" strokeWidth="1.6" strokeDasharray="15 5" />
      <Circle cx="24" cy="24" r="8" fill={withAlpha(tint, 0.14)} stroke={tint} strokeOpacity="0.9" strokeWidth="1" />
      <Circle cx="24" cy="24" r="3.2" fill={tint} />
    </Svg>
  );
}

export function StatusPill({ label, tone = 'success' }: { label: string; tone?: HudTone }) {
  const colors = useColors();
  const tint = toneColor(tone, colors);
  return (
    <View
      style={[
        hudStyles.pill,
        { borderColor: withAlpha(tint, 0.6), backgroundColor: withAlpha(tint, 0.1) },
      ]}
    >
      <View style={[hudStyles.pillDot, { backgroundColor: tint }]} />
      <Text style={[hudStyles.pillText, { color: tint }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

export function HudHeader({ topInset, onOptions }: { topInset: number; onOptions?: () => void }) {
  const colors = useColors();
  return (
    <View style={[hudStyles.header, { paddingTop: topInset }]}>
      <View style={hudStyles.brandLockup}>
        <BrandLogo />
        <View style={hudStyles.brandText}>
          <Text style={[hudStyles.brand, { color: colors.foreground }]}>JARVIS</Text>
          <Text style={[hudStyles.brandSub, { color: colors.mutedForeground }]} numberOfLines={1}>
            KİŞİSEL YAPAY ZEKA SİSTEMİ
          </Text>
        </View>
      </View>
      <View style={hudStyles.headerRight}>
        <StatusPill label="ÇEVRİMDIŞI" tone="success" />
        {onOptions ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Model yöneticisini aç"
            testID="open-model-manager"
            onPress={onOptions}
            hitSlop={10}
          >
            <Ionicons name="options-outline" size={22} color={colors.secondaryForeground} />
          </Pressable>
        ) : (
          <Ionicons name="options-outline" size={22} color={colors.secondaryForeground} />
        )}
      </View>
    </View>
  );
}

export interface MetricItem {
  icon: IconName;
  label: string;
  /** 0 ile 1 arası doluluk çubuğu */
  fill: number;
}

/** RAM / işlemci / model durumu şeridi (altında doluluk çubukları ile). */
export function MetricStrip({ items, caption }: { items: MetricItem[]; caption?: string }) {
  const colors = useColors();
  return (
    <View style={hudStyles.stripWrap}>
      <HudFrame contentStyle={hudStyles.stripRow}>
        {items.map((item, index) => {
          const fill = Math.max(0, Math.min(1, item.fill));
          return (
            <View key={`${item.label}-${index}`} style={hudStyles.metricCell}>
              {index > 0 ? (
                <View style={[hudStyles.metricDivider, { backgroundColor: withAlpha(colors.cyan, 0.2) }]} />
              ) : null}
              <View style={hudStyles.metricTop}>
                <Ionicons name={item.icon} size={14} color={colors.cyan} />
                <Text style={[hudStyles.metricLabel, { color: colors.foreground }]} numberOfLines={1}>
                  {item.label}
                </Text>
              </View>
              <View style={[hudStyles.metricTrack, { backgroundColor: withAlpha(colors.cyan, 0.16) }]}>
                <View
                  style={[
                    hudStyles.metricFill,
                    { width: `${Math.round(fill * 100)}%`, backgroundColor: colors.cyan },
                  ]}
                />
              </View>
            </View>
          );
        })}
      </HudFrame>
      {caption ? (
        <View style={[hudStyles.stripCaption, { backgroundColor: colors.background }]}>
          <Text style={[hudStyles.stripCaptionText, { color: colors.mutedForeground }]}>{caption}</Text>
        </View>
      ) : null}
    </View>
  );
}

/** Hızlı komut kutucuğu: üstte simge, altta yazı. */
export function HudTile({
  icon,
  label,
  onPress,
  testID,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  testID?: string;
}) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      onPress={onPress}
      style={({ pressed }) => [hudStyles.tile, pressed && hudStyles.pressed]}
    >
      <HudFrame style={hudStyles.tileFrame} contentStyle={hudStyles.tileContent}>
        <Ionicons name={icon} size={24} color={colors.cyan} />
        <Text style={[hudStyles.tileText, { color: colors.foreground }]} numberOfLines={2}>
          {label}
        </Text>
      </HudFrame>
    </Pressable>
  );
}

/** Alttaki sekme çubuğu: aktif sekmenin üstünde parlayan çizgi. */
export function HudTabBar({ state, descriptors, navigation }: BottomTabBarProps) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        hudStyles.tabBar,
        {
          backgroundColor: withAlpha(colors.surface, 0.97),
          borderTopColor: withAlpha(colors.cyan, 0.18),
          paddingBottom: Math.max(insets.bottom, 6),
        },
      ]}
    >
      {state.routes.map((route, index) => {
        const { options } = descriptors[route.key];
        const focused = state.index === index;
        const label = typeof options.title === 'string' ? options.title : route.name;
        const tint = focused ? colors.cyan : colors.mutedForeground;
        const onPress = () => {
          const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
          if (!focused && !event.defaultPrevented) {
            navigation.navigate(route.name, route.params);
          }
        };
        return (
          <Pressable
            key={route.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: focused }}
            accessibilityLabel={options.tabBarAccessibilityLabel ?? label}
            testID={options.tabBarButtonTestID}
            onPress={onPress}
            onLongPress={() => navigation.emit({ type: 'tabLongPress', target: route.key })}
            style={hudStyles.tabItem}
          >
            {focused ? (
              <View
                style={[
                  hudStyles.tabGlow,
                  { backgroundColor: colors.cyan, shadowColor: colors.cyan },
                ]}
              />
            ) : null}
            {options.tabBarIcon ? options.tabBarIcon({ focused, color: tint, size: 24 }) : null}
            <Text style={[hudStyles.tabLabel, { color: tint }]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export const hudStyles = StyleSheet.create({
  header: {
    paddingHorizontal: 18,
    paddingBottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  brandLockup: { flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1 },
  brandText: { flexShrink: 1 },
  brand: { fontSize: 20, fontWeight: '700', letterSpacing: 3.2 },
  brandSub: { fontSize: 8, fontWeight: '600', letterSpacing: 1.1, marginTop: 1 },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  pillDot: { width: 6, height: 6, borderRadius: 3 },
  pillText: { fontSize: 9, fontWeight: '700', letterSpacing: 1.1 },
  stripWrap: { marginHorizontal: 18, marginTop: 4 },
  stripRow: { flexDirection: 'row', paddingVertical: 11, paddingHorizontal: 6 },
  metricCell: { flex: 1, paddingHorizontal: 10, gap: 7 },
  metricDivider: { position: 'absolute', left: 0, top: 2, bottom: 2, width: 1 },
  metricTop: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  metricLabel: { fontSize: 11, fontWeight: '600', flexShrink: 1 },
  metricTrack: { height: 3, borderRadius: 2, overflow: 'hidden' },
  metricFill: { height: 3, borderRadius: 2 },
  stripCaption: { position: 'absolute', top: -7, alignSelf: 'center', paddingHorizontal: 8 },
  stripCaptionText: { fontSize: 8, fontWeight: '700', letterSpacing: 1.4 },
  tile: { flex: 1 },
  tileFrame: { flex: 1 },
  tileContent: { alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 14, paddingHorizontal: 4, minHeight: 82 },
  tileText: { fontSize: 11, fontWeight: '600', textAlign: 'center', lineHeight: 14 },
  pressed: { opacity: 0.6 },
  tabBar: { flexDirection: 'row', borderTopWidth: 1 },
  tabItem: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 3, paddingTop: 9, paddingBottom: 2 },
  tabGlow: {
    position: 'absolute',
    top: -1,
    width: '56%',
    height: 2,
    borderRadius: 2,
    shadowOpacity: 0.9,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 0 },
    elevation: 4,
  },
  tabLabel: { fontSize: 11, fontWeight: '600' },
});
