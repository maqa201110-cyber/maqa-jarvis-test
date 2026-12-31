import { Fragment, useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
  FlatList,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Circle, Defs, Line, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { HudBackdrop, HudHeader, HudTile, MetricStrip, withAlpha } from '@/components/hud';
import { cpuSummary, formatBytes, readDeviceProfile, type DeviceProfile } from '@/services/device/system';
import { MODEL_CATALOG, recommendedModel } from '@/services/models/catalog';
import { useModelRuntime } from '@/services/models/model-context';
import {
  createMessage,
  listMessages,
  type ChatMessage,
} from '@/services/db';
import { runAssistantCommand } from '@/services/assistant/commands';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { runExperimentalTask } from '@/services/agentLoop';
import {
  generate,
  getVisibleAssistantText,
  stopGeneration,
  stripThinkingBlocks,
} from '@/services/llm';
import {
  hasTurkishSpeechVoice,
  loadSpeechPreference,
  saveSpeechPreference,
  speakTurkishText,
  stopSpeaking,
} from '@/services/speech';
import * as Haptics from 'expo-haptics';
import {
  cancelListening,
  finishListening,
  isVoiceInputAvailable,
  setListeningLevelHandler,
  startListening,
} from '../../src/services/voice';

const QUICK_COMMANDS = ['Sistem durumu', 'Yardım', 'Not al'];

const QUICK_TILES = [
  { label: 'Sistem Durumu', icon: 'pulse-outline', send: 'Sistem durumu', testID: 'quick-sistem-durumu' },
  { label: 'Yardım & Komutlar', icon: 'help-circle-outline', send: 'Yardım', testID: 'quick-yardim' },
  { label: 'Not Al', icon: 'create-outline', send: 'Not al', testID: 'quick-not-al' },
  { label: 'Hatırlatıcı Kur', icon: 'notifications-outline', draft: '10 dakika sonra ', testID: 'quick-hatirlatici' },
] as const;

function modelFillFor(badge: string): number {
  if (badge.includes('YÜKLENMEDİ')) return 0.15;
  if (badge.includes('YÜKLENİYOR')) return 0.55;
  if (badge.includes('YÜKLÜ')) return 1;
  return 0.3;
}

type VoiceState = 'idle' | 'listening' | 'transcribing' | 'thinking' | 'speaking';

const VOICE_STATE_META: Record<VoiceState, { label: string; period: number; scale: number }> = {
  idle: { label: 'HAZIR', period: 2800, scale: 1.08 },
  listening: { label: 'DİNLİYORUM', period: 700, scale: 1.28 },
  transcribing: { label: 'ÇÖZÜMLÜYORUM', period: 950, scale: 1.14 },
  thinking: { label: 'DÜŞÜNÜYORUM', period: 1150, scale: 1.18 },
  speaking: { label: 'KONUŞUYORUM', period: 560, scale: 1.2 },
};

function stateColor(state: VoiceState, colors: ReturnType<typeof useColors>): string {
  switch (state) {
    case 'listening':
      return colors.destructive;
    case 'transcribing':
      return colors.warning;
    case 'speaking':
      return colors.success;
    default:
      return colors.cyan;
  }
}

function useVoicePulse(state: VoiceState): Animated.Value {
  const [pulse] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const half = VOICE_STATE_META[state].period / 2;
    pulse.setValue(0);
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: half,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0,
          duration: half,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, state]);
  return pulse;
}

function StatusOrb({ state, size = 30 }: { state: VoiceState; size?: number }) {
  const colors = useColors();
  const pulse = useVoicePulse(state);
  const tint = stateColor(state, colors);
  const scale = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [1, VOICE_STATE_META[state].scale],
  });
  const ringOpacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.9, 0.25] });
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View
        style={{
          position: 'absolute',
          width: size,
          height: size,
          borderRadius: size / 2,
          borderWidth: 1.5,
          borderColor: tint,
          opacity: ringOpacity,
          transform: [{ scale }],
        }}
      />
      <View
        style={{
          width: size * 0.34,
          height: size * 0.34,
          borderRadius: size * 0.17,
          backgroundColor: tint,
        }}
      />
    </View>
  );
}

const BAR_COUNT = 61;

function envelopeAt(index: number): number {
  const center = (BAR_COUNT - 1) / 2;
  const distance = Math.abs(index - center) / center;
  const peak = Math.pow(1 - distance, 1.7);
  const jitter = 0.5 + 0.5 * Math.abs(Math.sin(index * 2.31) * Math.cos(index * 0.77) + Math.sin(index * 0.41) * 0.35);
  return Math.max(0.05, Math.min(1, peak * Math.min(1, jitter)));
}

function VoiceBars({ state, level }: { state: VoiceState; level: number }) {
  const colors = useColors();
  const pulse = useVoicePulse(state);
  const tint = stateColor(state, colors);
  const active = state !== 'idle';
  const gain = state === 'listening' ? 0.25 + Math.min(1, level) * 0.75 : active ? 0.72 : 0.16;
  return (
    <View
      style={styles.hudBarsRow}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {Array.from({ length: BAR_COUNT }, (_, index) => {
        const env = envelopeAt(index);
        const high = Math.min(1, env * gain * 1.3 + 0.05);
        const low = Math.max(0.05, high * (index % 2 === 0 ? 0.3 : 0.6));
        const scaleY = pulse.interpolate({
          inputRange: [0, 1],
          outputRange: index % 2 === 0 ? [low, high] : [high, low],
        });
        return (
          <Animated.View
            key={index}
            style={[
              styles.hudBar,
              { backgroundColor: tint, opacity: 0.3 + env * 0.7, transform: [{ scaleY }] },
            ]}
          />
        );
      })}
    </View>
  );
}

const CIRCUITS: Array<Array<[number, number]>> = [
  [[78, 125], [50, 125], [38, 113], [0, 113]],
  [[96, 84], [64, 84], [50, 70], [0, 70]],
  [[96, 166], [64, 166], [50, 180], [0, 180]],
  [[104, 50], [76, 50], [64, 38], [22, 38]],
  [[104, 200], [76, 200], [64, 212], [22, 212]],
];

function pathOf(points: Array<[number, number]>, mirror: boolean): string {
  return points
    .map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${mirror ? 360 - x : x} ${y}`)
    .join(' ');
}

function CoreVisual({ state, size = 178 }: { state: VoiceState; size?: number }) {
  const colors = useColors();
  const { width: windowWidth } = useWindowDimensions();
  const pulse = useVoicePulse(state);
  const color = stateColor(state, colors);
  const meta = VOICE_STATE_META[state];
  const scale = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1 + (meta.scale - 1) * 0.45],
  });
  const full = size >= 150;
  const label = state === 'idle' ? (full ? 'YEREL SİSTEM AKTİF' : 'YEREL KOMUTLAR HAZIR') : meta.label;

  let art;
  if (full) {
    const width = Math.min(windowWidth, 440);
    const height = Math.round((width * 250) / 360);
    const cx = 180;
    const cy = 125;
    const ticks = Array.from({ length: 96 }, (_, i) => {
      const a = (i / 96) * Math.PI * 2;
      const long = i % 6 === 0;
      const r1 = 106;
      const r2 = long ? 99 : 102.5;
      return (
        <Line
          key={`t${i}`}
          x1={cx + Math.cos(a) * r1}
          y1={cy + Math.sin(a) * r1}
          x2={cx + Math.cos(a) * r2}
          y2={cy + Math.sin(a) * r2}
          stroke={color}
          strokeOpacity={long ? 0.85 : 0.4}
          strokeWidth="1"
        />
      );
    });
    const spokes = Array.from({ length: 12 }, (_, i) => {
      const a = (i / 12) * Math.PI * 2;
      return (
        <Line
          key={`s${i}`}
          x1={cx + Math.cos(a) * 38}
          y1={cy + Math.sin(a) * 38}
          x2={cx + Math.cos(a) * 66}
          y2={cy + Math.sin(a) * 66}
          stroke={color}
          strokeOpacity="0.28"
          strokeWidth="1"
        />
      );
    });
    const nodes = [-90, -18, 54, 126, 198].map((deg, i) => {
      const a = (deg * Math.PI) / 180;
      return <Circle key={`n${i}`} cx={cx + Math.cos(a) * 91} cy={cy + Math.sin(a) * 91} r="3.2" fill={color} />;
    });
    const circuits = CIRCUITS.flatMap((points, i) =>
      [false, true].map((mirror) => {
        const end = points[points.length - 1];
        const ex = mirror ? 360 - end[0] : end[0];
        return (
          <Fragment key={`c${i}${mirror ? 'r' : 'l'}`}>
            <Path d={pathOf(points, mirror)} stroke={color} strokeOpacity="0.38" strokeWidth="1" fill="none" />
            <Rect x={ex - 2.5} y={end[1] - 2.5} width="5" height="5" fill={color} fillOpacity="0.75" />
          </Fragment>
        );
      }),
    );
    art = (
      <Svg width={width} height={height} viewBox="0 0 360 250">
        <Defs>
          <RadialGradient id="orbHalo" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={color} stopOpacity="0.3" />
            <Stop offset="0.6" stopColor={color} stopOpacity="0.07" />
            <Stop offset="1" stopColor={color} stopOpacity="0" />
          </RadialGradient>
          <RadialGradient id="orbCore" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0.95" />
            <Stop offset="0.38" stopColor={color} stopOpacity="0.95" />
            <Stop offset="1" stopColor={color} stopOpacity="0" />
          </RadialGradient>
        </Defs>
        {circuits}
        <Circle cx={cx} cy={cy} r="122" fill="url(#orbHalo)" />
        {ticks}
        <Circle cx={cx} cy={cy} r="96" fill="none" stroke={color} strokeOpacity="0.3" strokeWidth="1" />
        <Circle cx={cx} cy={cy} r="91" fill="none" stroke={color} strokeOpacity="0.95" strokeWidth="5" strokeDasharray="105 42" rotation="-90" origin={`${cx}, ${cy}`} />
        <Circle cx={cx} cy={cy} r="80" fill="none" stroke={color} strokeOpacity="0.5" strokeWidth="1.5" strokeDasharray="3 5" />
        <Circle cx={cx} cy={cy} r="70" fill="none" stroke={color} strokeOpacity="0.8" strokeWidth="2" strokeDasharray="62 16" rotation="30" origin={`${cx}, ${cy}`} />
        {spokes}
        <Circle cx={cx} cy={cy} r="52" fill={withAlpha(color, 0.05)} stroke={color} strokeOpacity="0.6" strokeWidth="1.2" />
        <Circle cx={cx} cy={cy} r="38" fill={withAlpha(colors.card, 0.9)} stroke={color} strokeOpacity="0.95" strokeWidth="1.8" />
        <Line x1={cx - 126} y1={cy} x2={cx - 106} y2={cy} stroke={color} strokeOpacity="0.8" strokeWidth="1.4" />
        <Line x1={cx + 106} y1={cy} x2={cx + 126} y2={cy} stroke={color} strokeOpacity="0.8" strokeWidth="1.4" />
        <Line x1={cx} y1={cy - 118} x2={cx} y2={cy - 104} stroke={color} strokeOpacity="0.8" strokeWidth="1.4" />
        <Line x1={cx} y1={cy + 104} x2={cx} y2={cy + 118} stroke={color} strokeOpacity="0.8" strokeWidth="1.4" />
        {nodes}
        <Circle cx={cx} cy={cy} r="30" fill="url(#orbCore)" />
        <Circle cx={cx} cy={cy} r="6" fill="#FFFFFF" fillOpacity="0.92" />
      </Svg>
    );
  } else {
    const c = 89;
    const ticks = Array.from({ length: 60 }, (_, i) => {
      const a = (i / 60) * Math.PI * 2;
      const long = i % 5 === 0;
      return (
        <Line
          key={`t${i}`}
          x1={c + Math.cos(a) * 85}
          y1={c + Math.sin(a) * 85}
          x2={c + Math.cos(a) * (long ? 78 : 81.5)}
          y2={c + Math.sin(a) * (long ? 78 : 81.5)}
          stroke={color}
          strokeOpacity={long ? 0.85 : 0.4}
          strokeWidth="1.2"
        />
      );
    });
    art = (
      <Svg width={size} height={size} viewBox="0 0 178 178">
        <Defs>
          <RadialGradient id="miniHalo" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={color} stopOpacity="0.3" />
            <Stop offset="1" stopColor={color} stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Circle cx={c} cy={c} r="88" fill="url(#miniHalo)" />
        {ticks}
        <Circle cx={c} cy={c} r="70" fill="none" stroke={color} strokeOpacity="0.95" strokeWidth="5" strokeDasharray="92 36" rotation="-90" origin={`${c}, ${c}`} />
        <Circle cx={c} cy={c} r="55" fill="none" stroke={color} strokeOpacity="0.55" strokeWidth="1.4" strokeDasharray="3 5" />
        <Circle cx={c} cy={c} r="40" fill={withAlpha(colors.card, 0.9)} stroke={color} strokeOpacity="0.95" strokeWidth="2" />
        <Circle cx={c} cy={c} r="22" fill={withAlpha(color, 0.18)} />
        <Circle cx={c} cy={c} r="9" fill={color} />
        <Circle cx={c} cy={c} r="3.4" fill="#FFFFFF" fillOpacity="0.9" />
      </Svg>
    );
  }

  return (
    <View style={styles.coreWrap} accessibilityLabel="JARVIS çevrimdışı çekirdeği">
      <Animated.View style={{ transform: [{ scale }] }}>{art}</Animated.View>
      <View style={styles.coreCaption}>
        <View style={[styles.liveDot, { backgroundColor: color }]} />
        <Text style={[styles.coreCaptionText, { color }]}>{label}</Text>
      </View>
    </View>
  );
}

function MessageBubble({
  message,
  canContinue,
  onContinue,
}: {
  message: ChatMessage;
  canContinue: boolean;
  onContinue: () => void;
}) {
  const colors = useColors();
  const isUser = message.role === 'user';
  return (
    <View style={[styles.messageRow, isUser && styles.userMessageRow]}>
      {!isUser && (
        <View style={[styles.messageMark, { borderColor: colors.cyanDim }]}>
          <Ionicons name="sparkles" size={13} color={colors.cyan} />
        </View>
      )}
      <View style={styles.messageContent}>
        <View
          style={[
            styles.messageBubble,
            {
              backgroundColor: isUser ? colors.accent : colors.card,
              borderColor: isUser ? colors.cyanDim : colors.border,
            },
            isUser && styles.userBubble,
          ]}
        >
          <Text style={[styles.messageText, { color: colors.foreground }]}>{message.content}</Text>
          <Text style={[styles.messageTime, { color: colors.mutedForeground }]}>
            {new Date(message.createdAt).toLocaleTimeString('tr-TR', {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </Text>
        </View>
        {canContinue ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Yanıtı devam ettir"
            testID="continue-generation"
            onPress={onContinue}
            style={({ pressed }) => [
              styles.continueButton,
              { borderColor: colors.outline },
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.continueText, { color: colors.cyan }]}>Devam et</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

export default function AssistantScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const modelRuntime = useModelRuntime();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [profile, setProfile] = useState<DeviceProfile | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [taskStatus, setTaskStatus] = useState<string | null>(null);
  const taskStopRef = useRef(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [continueMessageId, setContinueMessageId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [speechEnabled, setSpeechEnabled] = useState(false);
  const [speechPreferenceReady, setSpeechPreferenceReady] = useState(false);
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [level, setLevel] = useState(0);
  const voiceInputAvailable = isVoiceInputAvailable();
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const stopRequestedRef = useRef(false);
  const speechEnabledRef = useRef(false);
  const speechTogglePendingRef = useRef(false);
  const speechRequestVersionRef = useRef(0);
  const missingTurkishVoiceWarnedRef = useRef(false);

  const stopCurrentSpeech = useCallback(() => {
    speechRequestVersionRef.current += 1;
    setSpeaking(false);
    void stopSpeaking();
  }, []);

  const showMissingTurkishVoiceWarning = useCallback(() => {
    if (missingTurkishVoiceWarnedRef.current) return;
    missingTurkishVoiceWarnedRef.current = true;
    Alert.alert(
      'Türkçe ses gerekli',
      'Telefonda Türkçe ses paketi yok. Ayarlar → Google metin okuma → ses verisini yükle.',
    );
  }, []);

  const speakCompletedReply = useCallback(
    async (text: string) => {
      if (!speechEnabledRef.current || !text.trim()) return;
      const requestVersion = speechRequestVersionRef.current;
      try {
        const hasTurkishVoice = await hasTurkishSpeechVoice();
        if (
          !speechEnabledRef.current ||
          requestVersion !== speechRequestVersionRef.current
        ) {
          return;
        }
        if (!hasTurkishVoice) {
          showMissingTurkishVoiceWarning();
          return;
        }
        speakTurkishText(text, {
          onStart: () => setSpeaking(true),
          onDone: () => setSpeaking(false),
          onStopped: () => setSpeaking(false),
          onError: () => setSpeaking(false),
        });
      } catch {
        setError('Türkçe sesler kontrol edilemedi.');
      }
    },
    [showMissingTurkishVoiceWarning],
  );

  const toggleSpeech = async () => {
    if (!speechPreferenceReady || speechTogglePendingRef.current) return;
    speechTogglePendingRef.current = true;
    const enabled = !speechEnabledRef.current;
    speechEnabledRef.current = enabled;
    setSpeechEnabled(enabled);
    setError(null);

    if (!enabled) stopCurrentSpeech();

    try {
      await saveSpeechPreference(enabled);
    } catch {
      setError('Sesli yanıt tercihi kaydedilemedi.');
    }
    speechTogglePendingRef.current = false;

    if (enabled && speechEnabledRef.current) {
      try {
        const hasTurkishVoice = await hasTurkishSpeechVoice();
        if (speechEnabledRef.current && !hasTurkishVoice) {
          showMissingTurkishVoiceWarning();
        }
      } catch {
        setError('Türkçe sesler kontrol edilemedi.');
      }
    }
  };

  useEffect(() => {
    let active = true;
    const loadPreference = async () => {
      try {
        const enabled = await loadSpeechPreference();
        if (!active) return;
        speechEnabledRef.current = enabled;
        setSpeechEnabled(enabled);
        if (enabled) {
          const hasTurkishVoice = await hasTurkishSpeechVoice();
          if (active && speechEnabledRef.current && !hasTurkishVoice) {
            showMissingTurkishVoiceWarning();
          }
        }
      } catch {
        if (active) setError('Sesli yanıt tercihi yüklenemedi.');
      } finally {
        if (active) setSpeechPreferenceReady(true);
      }
    };

    void loadPreference();
    return () => {
      active = false;
      speechEnabledRef.current = false;
      stopCurrentSpeech();
    };
  }, [showMissingTurkishVoiceWarning, stopCurrentSpeech]);

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardVisible(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardVisible(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  useEffect(() => {
    setListeningLevelHandler(setLevel);
    return () => setListeningLevelHandler(null);
  }, []);

  useFocusEffect(
    useCallback(
      () => () => {
        void cancelListening();
        setListening(false);
      },
      [],
    ),
  );

  useFocusEffect(
    useCallback(() => {
      let active = true;
      const refresh = async () => {
        try {
          const [savedMessages, deviceProfile] = await Promise.all([
            listMessages(),
            readDeviceProfile(),
          ]);
          if (active) {
            setMessages(savedMessages);
            setProfile(deviceProfile);
            setError(null);
          }
        } catch {
          if (active) setError('Yerel hafızaya erişilemedi. Uygulamayı yeniden açıp tekrar deneyin.');
        } finally {
          if (active) setLoading(false);
        }
      };

      void refresh();
      const timer = setInterval(() => {
        void readDeviceProfile().then((value) => {
          if (active) setProfile(value);
        });
      }, 15_000);
      return () => {
        active = false;
        clearInterval(timer);
      };
    }, []),
  );

  const streamModelReply = async (
    history: ChatMessage[],
    prompt: string,
    liveMessage: ChatMessage,
  ) => {
    setMessages((current) => [...current, liveMessage]);
    setIsGenerating(true);
    stopRequestedRef.current = false;
    let streamedText = '';
    let generationSucceeded = true;

    try {
      const result = await generate(history, prompt, (token) => {
        if (stopRequestedRef.current) return;
        streamedText += token;
        const visible = getVisibleAssistantText(streamedText);
        const content = visible.text || (visible.thinking ? 'Düşünüyor…' : '');
        setMessages((current) =>
          current.map((message) =>
            message.id === liveMessage.id ? { ...message, content } : message,
          ),
        );
      });
      const finalText =
        stripThinkingBlocks(result.text).trim() ||
        getVisibleAssistantText(streamedText, true).text.trim();
      if (finalText) {
        const assistantMessage = await createMessage('assistant', finalText);
        setMessages((current) =>
          current.map((message) =>
            message.id === liveMessage.id ? assistantMessage : message,
          ),
        );
        if (!result.wasCutOff && !stopRequestedRef.current) {
          void speakCompletedReply(finalText);
        }
        setContinueMessageId(
          result.wasCutOff && !stopRequestedRef.current ? assistantMessage.id : null,
        );
      } else {
        setMessages((current) => current.filter((message) => message.id !== liveMessage.id));
        if (!stopRequestedRef.current) {
          generationSucceeded = false;
          setError('Model yanıt üretmedi. Lütfen yeniden deneyin.');
        }
      }
    } catch {
      const partialText = getVisibleAssistantText(streamedText, true).text.trim();
      if (stopRequestedRef.current && partialText) {
        const assistantMessage = await createMessage('assistant', stripThinkingBlocks(partialText));
        setMessages((current) =>
          current.map((message) =>
            message.id === liveMessage.id ? assistantMessage : message,
          ),
        );
      } else {
        generationSucceeded = false;
        setMessages((current) => current.filter((message) => message.id !== liveMessage.id));
        if (!stopRequestedRef.current) {
          setError('Çevrimdışı yanıt üretilemedi. Modeli Modeller sekmesinden yeniden yükleyin.');
        }
      }
    } finally {
      setIsGenerating(false);
    }

    if (generationSucceeded && !stopRequestedRef.current) {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
  };

  const send = async (value = draft) => {
    const content = value.trim();
    if (!content || busy) return;
    stopCurrentSpeech();
    const history = messages.slice(-6);
    setDraft('');
    setBusy(true);
    setError(null);
    setContinueMessageId(null);
    try {
      await Haptics.selectionAsync();
      const userMessage = await createMessage('user', content);
      setMessages((current) => [...current, userMessage]);

      if (/^g[oö]rev\s*:/i.test(content)) {
        const enabled = (await AsyncStorage.getItem('jarvisExperimentalTasksEnabled')) === 'true';
        if (!enabled) {
          const message = 'Deneysel görev modu kapalı. Modeller sekmesinden açabilirsin.';
          const assistantMessage = await createMessage('assistant', message);
          setMessages((current) => [...current, assistantMessage]);
          return;
        }
        taskStopRef.current = false;
        setTaskStatus('Görev hazırlanıyor…');
        const result = await runExperimentalTask(content.replace(/^g[oö]rev\s*:/i, '').trim(), {
          onStep: (step) => setTaskStatus(`Adım ${step.index}/${step.total}: ${step.description}`),
          isStopped: () => taskStopRef.current,
          confirmRisk: (target) => new Promise((resolve) => Alert.alert('İşlem onayı', `Şuna dokunayım mı: ${target}?`, [
            { text: 'Vazgeç', style: 'cancel', onPress: () => resolve(false) },
            { text: 'Onayla', onPress: () => resolve(true) },
          ])),
        });
        setTaskStatus(null);
        const assistantMessage = await createMessage('assistant', result);
        setMessages((current) => [...current, assistantMessage]);
        void speakCompletedReply(result);
        return;
      }

      const reply = await runAssistantCommand(content);
      if (reply !== null) {
        const isOneShotScreenRead = /^(ekrani oku|ekranda ne var|ekrani ozetle)$/i.test(
          content.trim().toLocaleLowerCase('tr-TR').replace(/[çğıöşü]/g, (character) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' }[character] ?? character)),
        );
        const assistantMessage: ChatMessage = isOneShotScreenRead
          ? { id: `volatile-${Date.now().toString(36)}`, role: 'assistant', content: reply, createdAt: new Date().toISOString() }
          : await createMessage('assistant', reply);
        setMessages((current) => [...current, assistantMessage]);
        void speakCompletedReply(reply);
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        return;
      }

      if (modelRuntime.state !== 'loaded') {
        const guidance =
          modelRuntime.state === 'loading'
            ? 'Model yükleniyor. Hazır olduğunda mesajınızı yeniden gönderin.'
            : modelRuntime.loadError
              ? 'Model yüklenemedi. Modeller sekmesinden yeniden yükleyin.'
              : 'Serbest sohbet için Modeller sekmesinden bir model indirin ve yükleyin.';
        const assistantMessage = await createMessage('assistant', guidance);
        setMessages((current) => [...current, assistantMessage]);
        void speakCompletedReply(guidance);
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        return;
      }

      const liveMessage: ChatMessage = {
        id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 11)}`,
        role: 'assistant',
        content: '',
        createdAt: new Date().toISOString(),
      };
      await streamModelReply(history, content, liveMessage);
    } catch {
      setError('Komut çalıştırılamadı. Lütfen yeniden deneyin.');
    } finally {
      setBusy(false);
    }
  };

  const continueGeneration = async (messageId: string) => {
    if (busy || modelRuntime.state !== 'loaded') return;
    stopCurrentSpeech();
    const messageIndex = messages.findIndex((message) => message.id === messageId);
    if (messageIndex < 0) return;

    const history = messages.slice(0, messageIndex + 1).slice(-6);
    const liveMessage: ChatMessage = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 11)}`,
      role: 'assistant',
      content: '',
      createdAt: new Date().toISOString(),
    };
    setBusy(true);
    setError(null);
    setContinueMessageId(null);
    try {
      await streamModelReply(
        history,
        'Önceki yanıtını kaldığın yerden devam ettir. Tekrar etme.',
        liveMessage,
      );
    } catch {
      setError('Yanıt devam ettirilemedi. Lütfen yeniden deneyin.');
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    if (!isGenerating) return;
    stopRequestedRef.current = true;
    try {
      await stopGeneration();
    } catch {
      setError('Yanıt durdurulamadı. Lütfen tekrar deneyin.');
    }
  };

  const params = useLocalSearchParams<{ draft?: string }>();
  useEffect(() => {
    if (typeof params.draft === 'string' && params.draft.length > 0) {
      setDraft(params.draft);
      router.setParams({ draft: undefined });
      setTimeout(() => inputRef.current?.focus(), 200);
    }
  }, [params.draft]);

  const toggleListening = async () => {
    if (busy || transcribing) return;
    setError(null);

    if (listening) {
      setListening(false);
      setTranscribing(true);
      let recognized: string | null = null;
      try {
        const outcome = await finishListening();
        if (outcome.ok) {
          recognized = outcome.text;
        } else {
          setError(outcome.message);
        }
      } catch {
        setError('Ses çözümlenemedi. Lütfen yeniden deneyin.');
      } finally {
        setTranscribing(false);
      }
      if (recognized) await send(recognized);
      return;
    }

    stopCurrentSpeech();
    try {
      const outcome = await startListening();
      if (outcome.ok) {
        setListening(true);
        await Haptics.selectionAsync();
      } else {
        setError(outcome.message);
      }
    } catch {
      setError('Mikrofon başlatılamadı. Lütfen yeniden deneyin.');
    }
  };

  const voiceState: VoiceState = listening
    ? 'listening'
    : transcribing
      ? 'transcribing'
      : busy || isGenerating
        ? 'thinking'
        : speaking
          ? 'speaking'
          : 'idle';
  const voiceMeta = VOICE_STATE_META[voiceState];

  const recommended = recommendedModel(profile);
  const activeModel = MODEL_CATALOG.find((model) => model.id === modelRuntime.modelId);
  const modelStateLabel =
    modelRuntime.state === 'loaded'
      ? 'YÜKLÜ'
      : modelRuntime.state === 'loading'
        ? 'YÜKLENİYOR'
        : 'YÜKLENMEDİ';
  const modelBadge = `${activeModel?.parameterCount ?? recommended.parameterCount} · ${modelStateLabel}`;
  const contentBottom = Platform.OS === 'web' ? 34 : Math.max(insets.bottom, 8);

  return (
    <KeyboardAvoidingView
      style={[styles.screen, { backgroundColor: colors.background }]}
      behavior="padding"
      keyboardVerticalOffset={0}
    >
      <HudBackdrop />
      <HudHeader
        topInset={Platform.OS === 'web' ? 67 : insets.top + 8}
        onOptions={() => router.push('/models')}
      />

      <MetricStrip
        items={[
          {
            icon: 'hardware-chip-outline',
            label: `${formatBytes(profile?.totalMemoryBytes ?? null, 0)} RAM`,
            fill: Math.min(1, (profile?.totalMemoryBytes ?? 0) / (8 * 1024 * 1024 * 1024)),
          },
          {
            icon: 'flash-outline',
            label: profile ? cpuSummary(profile.cpuArchitectures) : 'Taranıyor',
            fill: profile ? 1 : 0.2,
          },
          { icon: 'cube-outline', label: modelBadge, fill: modelFillFor(modelBadge) },
        ]}
      />

      {messages.length > 0 && !keyboardVisible ? (
        <View style={styles.persistentCore}>
          <CoreVisual state={voiceState} size={92} />
          <VoiceBars state={voiceState} level={level} />
        </View>
      ) : null}

      {messages.length > 0 && keyboardVisible ? (
        <View
          style={styles.statusRow}
          accessibilityRole="text"
          accessibilityLabel={`Durum: ${voiceMeta.label}`}
        >
          <StatusOrb state={voiceState} />
          <Text style={[styles.statusText, { color: stateColor(voiceState, colors) }]}>
            {voiceMeta.label}
          </Text>
        </View>
      ) : null}

      {messages.length === 0 && !loading ? (
        <View style={styles.welcomeArea}>
            <CoreVisual state={voiceState} />
            <VoiceBars state={voiceState} level={level} />
            <Text style={[styles.welcomeTitle, { color: colors.foreground }]}>Sistem Hazır.</Text>
            <Text style={[styles.welcomeCopy, { color: colors.mutedForeground }]}>
              Çevrimdışı kişisel asistanın her an hazırda bekliyor. Not, alarm, hatırlatıcı ve sistem durumu komutlarını yönet.
            </Text>
            <View style={styles.tileRow}>
              {QUICK_TILES.map((tile) => (
                <HudTile
                  key={tile.label}
                  icon={tile.icon}
                  label={tile.label}
                  testID={tile.testID}
                  onPress={() => {
                    if ('send' in tile) {
                      void send(tile.send);
                    } else {
                      setDraft(tile.draft);
                      inputRef.current?.focus();
                    }
                  }}
                />
              ))}
            </View>
          </View>
      ) : (
        <FlatList
          style={styles.messageList}
          contentContainerStyle={styles.messageListContent}
          data={[...messages].reverse()}
          inverted
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <MessageBubble
              message={item}
              canContinue={continueMessageId === item.id && !busy}
              onContinue={() => void continueGeneration(item.id)}
            />
          )}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          scrollEnabled={messages.length > 0}
            ListHeaderComponent={
            busy ? (
              <View style={styles.thinkingRow}>
                <ActivityIndicator color={colors.cyan} size="small" />
                <Text style={[styles.thinkingText, { color: colors.mutedForeground }]}>
                  {isGenerating ? 'Yerel model yanıt yazıyor' : 'Yerel komut işleniyor'}
                </Text>
              </View>
              ) : undefined
          }
          ListEmptyComponent={
            loading ? (
              <View style={styles.loadingView}>
                <ActivityIndicator color={colors.cyan} />
              </View>
              ) : undefined
          }
        />
      )}

      {error ? (
        <View style={[styles.errorBar, { borderColor: colors.destructive, backgroundColor: colors.card }]}>
          <Ionicons name="alert-circle-outline" size={16} color={colors.destructive} />
          <Text style={[styles.errorText, { color: colors.destructive }]}>{error}</Text>
        </View>
      ) : null}

      {taskStatus ? (
        <View style={{ marginHorizontal: 16, marginBottom: 8, padding: 10, borderRadius: 10, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.cyanDim, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Text style={{ color: colors.foreground, flex: 1, fontSize: 12 }}>{taskStatus}</Text>
          <Pressable onPress={() => { taskStopRef.current = true; setTaskStatus('Durduruluyor…'); }} style={{ backgroundColor: colors.destructive, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8 }}>
            <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 12 }}>DURDUR</Text>
          </Pressable>
        </View>
      ) : null}
      <View style={[styles.composerDock, { paddingBottom: contentBottom }]}>
        <View
          style={[
            styles.composerHud,
            {
              backgroundColor: withAlpha(colors.card, 0.94),
              borderColor: withAlpha(listening ? colors.destructive : colors.cyan, 0.55),
              shadowColor: listening ? colors.destructive : colors.cyan,
            },
          ]}
        >
          {voiceInputAvailable ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={listening ? 'Dinlemeyi bitir ve gönder' : 'Konuşarak komut ver'}
              testID="toggle-listening"
              disabled={busy || transcribing}
              onPress={() => void toggleListening()}
              style={({ pressed }) => [
                styles.micCircle,
                {
                  borderColor: withAlpha(listening ? colors.destructive : colors.cyan, 0.85),
                  backgroundColor: withAlpha(listening ? colors.destructive : colors.cyan, listening ? 0.2 : 0.1),
                },
                pressed && styles.pressed,
              ]}
              hitSlop={6}
            >
              {transcribing ? (
                <ActivityIndicator size="small" color={colors.warning} />
              ) : (
                <Ionicons
                  name={listening ? 'stop' : 'mic'}
                  size={20}
                  color={listening ? colors.destructive : colors.cyan}
                />
              )}
            </Pressable>
          ) : null}
          <TextInput
            ref={inputRef}
            accessibilityLabel="JARVIS komutunu yaz"
            testID="assistant-input"
            value={draft}
            onChangeText={setDraft}
            onSubmitEditing={() => void send()}
            placeholder="Bir komut yaz…"
            placeholderTextColor={colors.mutedForeground}
            style={[styles.input, { color: colors.foreground }]}
            multiline
            maxLength={1200}
            returnKeyType="send"
            blurOnSubmit={false}
            editable={!busy}
          />
          <Pressable
            accessibilityRole="switch"
            accessibilityLabel={`Sesli yanıt ${speechEnabled ? 'açık' : 'kapalı'}`}
            accessibilityHint="Asistan yanıtlarını Türkçe sesle okur"
            accessibilityState={{ checked: speechEnabled, disabled: !speechPreferenceReady }}
            testID="toggle-speech"
            disabled={!speechPreferenceReady}
            onPress={() => void toggleSpeech()}
            style={({ pressed }) => [styles.speechToggle, pressed && styles.pressed]}
            hitSlop={8}
          >
            <Ionicons
              name={speechEnabled ? 'volume-high-outline' : 'volume-mute-outline'}
              size={20}
              color={speechEnabled ? colors.cyan : colors.mutedForeground}
            />
            <Text style={[styles.speechToggleText, { color: colors.secondaryForeground }]}>
              Sesli yanıt
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={isGenerating ? 'Yanıtı durdur' : 'Komutu gönder'}
            testID={isGenerating ? 'stop-generation' : 'send-command'}
            disabled={isGenerating ? false : !draft.trim() || busy}
            onPress={() => void (isGenerating ? stop() : send())}
            hitSlop={8}
            style={({ pressed }) => [
              styles.sendCircle,
              {
                backgroundColor: isGenerating
                  ? colors.destructive
                  : draft.trim() && !busy
                    ? colors.cyan
                    : withAlpha(colors.cyan, 0.3),
              },
              pressed && styles.pressed,
            ]}
          >
            {isGenerating ? (
              <Ionicons name="stop" size={18} color={colors.background} />
            ) : busy ? (
              <ActivityIndicator size="small" color={colors.background} />
            ) : (
              <Ionicons name="arrow-up" size={20} color={colors.background} />
            )}
          </Pressable>
        </View>
        <Text style={[styles.footerNote, { color: colors.mutedForeground }]}>
          Verileriniz tamamen bu cihazda saklanır.
        </Text>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  hudBarsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 40,
    gap: 2.5,
    alignSelf: 'center',
    marginTop: 4,
    marginBottom: 6,
  },
  hudBar: { width: 2, height: 36, borderRadius: 1 },
  tileRow: { flexDirection: 'row', gap: 9, alignSelf: 'stretch', paddingHorizontal: 18, marginTop: 22 },
  composerHud: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1.5,
    borderRadius: 30,
    paddingHorizontal: 7,
    paddingVertical: 6,
    shadowOpacity: 0.45,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 0 },
    elevation: 6,
  },
  micCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  screen: { flex: 1 },
  header: {
    paddingHorizontal: 22,
    paddingBottom: 14,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  brandLockup: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  brandGlyph: {
    width: 38,
    height: 38,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brand: { fontSize: 17, fontWeight: '700', letterSpacing: 2.4 },
  brandSub: { fontSize: 8, fontWeight: '600', letterSpacing: 1.8, marginTop: 3 },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 18 },
  offlineBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  offlineText: { fontSize: 8, letterSpacing: 1.15, fontWeight: '700' },
  liveDot: { width: 6, height: 6, borderRadius: 3 },
  systemStrip: {
    marginHorizontal: 18,
    minHeight: 38,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingHorizontal: 8,
  },
  stripItem: { flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 1 },
  stripText: { fontSize: 9, fontWeight: '600', letterSpacing: 0.2 },
  stripDivider: { width: 1, height: 15 },
  welcomeArea: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 28 },
  coreWrap: { alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  coreCaption: { marginTop: -7, flexDirection: 'row', alignItems: 'center', gap: 7 },
  coreCaptionText: { fontSize: 8, letterSpacing: 1.8, fontWeight: '700' },
  welcomeTitle: { fontSize: 27, fontWeight: '600', letterSpacing: 0.2, marginTop: 4 },
  welcomeCopy: {
    fontSize: 13,
    lineHeight: 20,
    textAlign: 'center',
    maxWidth: 290,
    marginTop: 9,
  },
  quickCommands: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 20 },
  quickChip: { borderWidth: 1, paddingHorizontal: 12, paddingVertical: 9 },
  quickText: { fontSize: 11, fontWeight: '500' },
  messageList: { flex: 1, marginTop: 10 },
  messageListContent: { paddingHorizontal: 17, paddingTop: 16, paddingBottom: 14, flexGrow: 1 },
  messageRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, marginBottom: 14 },
  userMessageRow: { justifyContent: 'flex-end' },
  messageContent: { maxWidth: '84%', flexShrink: 1 },
  messageMark: {
    width: 26,
    height: 26,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  messageBubble: {
    maxWidth: '100%',
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingTop: 11,
    paddingBottom: 8,
    borderTopLeftRadius: 3,
    borderTopRightRadius: 15,
    borderBottomLeftRadius: 15,
    borderBottomRightRadius: 15,
  },
  userBubble: { borderTopLeftRadius: 15, borderTopRightRadius: 3 },
  messageText: { fontSize: 14, lineHeight: 21 },
  messageTime: { fontSize: 9, textAlign: 'right', marginTop: 6 },
  continueButton: {
    alignSelf: 'flex-start',
    marginTop: 6,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  continueText: { fontSize: 10, fontWeight: '600' },
  thinkingRow: { flexDirection: 'row', alignItems: 'center', gap: 9, padding: 14 },
  thinkingText: { fontSize: 11 },
  loadingView: { flex: 1, minHeight: 100, justifyContent: 'center', alignItems: 'center' },
  errorBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginHorizontal: 18,
    marginBottom: 7,
  },
  errorText: { fontSize: 11, flex: 1 },
  composerDock: { paddingHorizontal: 16, paddingTop: 9 },
  composer: {
    minHeight: 54,
    maxHeight: 124,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 15,
    paddingRight: 11,
    gap: 8,
    borderRadius: 18,
  },
  input: { flex: 1, fontSize: 14, lineHeight: 20, paddingTop: 14, paddingBottom: 12, maxHeight: 98 },
  speechToggle: {
    height: 36,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
    gap: 3,
  },
  speechToggleText: { fontSize: 8, fontWeight: '600' },
  persistentCore: { alignItems: 'center', marginTop: 6 },
  barsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    height: 36,
    marginTop: 6,
    marginBottom: 6,
  },
  bar: { width: 3, height: 34, borderRadius: 2 },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
    marginTop: 8,
    minHeight: 34,
  },
  statusText: { fontSize: 9, fontWeight: '700', letterSpacing: 1.6 },
  micButton: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  footerNote: { fontSize: 9, textAlign: 'center', marginTop: 8, letterSpacing: 0.3 },
  pressed: { opacity: 0.72, transform: [{ scale: 0.98 }] },
});
