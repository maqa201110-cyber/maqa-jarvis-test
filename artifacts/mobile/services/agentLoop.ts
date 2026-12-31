import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { generate } from '@/services/llm';
import { isServiceEnabled, readScreen, performAction, tapByText, typeText } from '@/modules/jarvis-accessibility';
import { getSetting } from '@/services/db';

export type AgentStep = { index: number; total: number; description: string };
export type AgentCallbacks = { onStep: (step: AgentStep) => void; isStopped: () => boolean; confirmRisk: (target: string) => Promise<boolean> };
const RISKY = /(gonder|ode|satın al|satin al|sil|onayla|kaldir|kaldır|transfer|paylas|paylaş)/i;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function runExperimentalTask(task: string, callbacks: AgentCallbacks): Promise<string> {
  if (Platform.OS !== 'android' || !isServiceEnabled()) return 'Erişilebilirlik hizmeti kapalı.';
  if ((await getSetting('jarvisAccessibilityReadingEnabled')) !== 'true') return 'Ekran okumayı Modeller sekmesinden aç.';
  if ((await AsyncStorage.getItem('jarvisExperimentalTasksEnabled')) !== 'true') return 'Deneysel görev modu kapalı.';
  const previous: string[] = [];
  for (let index = 1; index <= 8; index += 1) {
    if (callbacks.isStopped()) return 'Görev kullanıcı tarafından durduruldu.';
    let screen = readScreen();
    if (screen.blocked && screen.reason === 'own_app') {
      callbacks.onStep({ index, total: 8, description: 'Jarvis ana ekrana geçiyor' });
      const home = performAction('home');
      if (!home.implemented) return home.message;
      await wait(1200);
      screen = readScreen();
    }
    if (screen.blocked) return 'Güvenlik nedeniyle bu uygulamada görev durduruldu.';
    if (!screen.implemented || !screen.text) return screen.message;
    const prompt = `Aşağıdaki görevi tamamlamak için SADECE tek JSON eylemi üret. İzinli action: tap,type,scroll,back,home,done. Şema: {"action":"tap|type|scroll|back|home|done","text":"..."}. Başka açıklama yazma. Görev: ${task}\nEkran metni: ${screen.text.slice(0, 2400)}\nÖnceki adımlar: ${previous.join(' | ')}\n/no_think`;
    let raw = '';
    try { const result = await generate([], prompt, (token) => { raw += token; }); raw = result.text || raw; }
    catch { return 'Görev için model yanıtı alınamadı.'; }
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) return 'Model geçerli JSON üretmedi; görev durduruldu.';
    let action: { action?: string; text?: string };
    try { action = JSON.parse(match[0]); } catch { return 'Eylem JSON biçiminde değil; görev durduruldu.'; }
    if (!['tap','type','scroll','back','home','done'].includes(action.action ?? '')) return 'Tanınmayan eylem; görev durduruldu.';
    const text = (action.text ?? '').trim();
    if (action.action === 'done') return 'Görev tamamlandı.';
    const description = action.action === 'tap' ? `“${text}” öğesine dokunuyorum` : action.action === 'type' ? 'Metin alanına yazıyorum' : action.action === 'scroll' ? 'Ekranı kaydırıyorum' : action.action === 'back' ? 'Geri gidiyorum' : 'Ana ekrana dönüyorum';
    callbacks.onStep({ index, total: 8, description });
    if (callbacks.isStopped()) return 'Görev kullanıcı tarafından durduruldu.';
    if (action.action === 'tap') {
      if (RISKY.test(text) && !(await callbacks.confirmRisk(text))) return 'Riskli işlem kullanıcı tarafından onaylanmadı; görev durduruldu.';
      const result = tapByText(text); if (!result.implemented) return result.message;
    } else if (action.action === 'type') {
      const result = typeText(text); if (!result.implemented) return result.message;
    } else if (action.action === 'scroll') {
      const direction = ['up','down','left','right'].includes(text) ? text : 'down';
      const result = performAction(`scroll_${direction}`); if (!result.implemented) return result.message;
    } else {
      const result = performAction(action.action); if (!result.implemented) return result.message;
    }
    previous.push(`${index}. ${description}`);
    await wait(900);
  }
  return 'Güvenlik sınırı: En fazla 8 adım tamamlandı.';
}
