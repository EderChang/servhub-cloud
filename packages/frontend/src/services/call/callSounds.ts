/**
 * 通话铃声服务（呼入/呼出等待铃声、呼叫保持提示音）
 *
 * - 登录后惰性拉取一次导航设置，取得自定义铃声附件 ID 并缓存为 objectURL；
 *   拉取失败静默降级（走合成默认音）。
 * - 所有播放前先尝试解锁 AudioContext（复制 NotificationCenter 的手势解锁范式，
 *   浏览器自动播放策略要求先有用户手势）。
 * - 无自定义铃声时用 AudioContext 振荡器合成柔和的双音循环 / 短促双哔。
 *
 * 调试口：window.__callSoundEvents 记录 start/stop/playHold 事件，
 * 供 headless 环境验证播放钩子在 phase 变化时被正确调用（保留便于排查）。
 */
import { attachmentsApi, settingsApi } from '../../api';

type CallSoundEvent = { type: 'start' | 'stop' | 'playHold'; at: number; reason?: string };

declare global {
  interface Window {
    __callSoundEvents?: CallSoundEvent[];
  }
}

function recordEvent(type: CallSoundEvent['type'], reason?: string): void {
  try {
    window.__callSoundEvents = window.__callSoundEvents || [];
    window.__callSoundEvents.push({ type, at: Date.now(), reason });
  } catch {
    /* 忽略 */
  }
}

// ── 设置/铃声缓存 ──────────────────────────────────────────
let configPromise: Promise<{ ringtoneAttachmentId: string; holdAttachmentId: string }> | null = null;
const ringtoneCache = new Map<string, string>(); // attachmentId → objectURL

/** 惰性拉取一次设置并预下载两个通话铃声（失败静默降级为空串） */
export function prefetchCallSounds(): Promise<{ ringtoneAttachmentId: string; holdAttachmentId: string }> {
  if (!configPromise) {
    configPromise = (async () => {
      try {
        const config = await settingsApi.getNavigation();
        const ringtoneAttachmentId =
          typeof config.callRingtoneSoundAttachmentId === 'string'
            ? config.callRingtoneSoundAttachmentId
            : '';
        const holdAttachmentId =
          typeof config.callHoldSoundAttachmentId === 'string'
            ? config.callHoldSoundAttachmentId
            : '';
        // 后台预下载，播放时零等待；失败静默
        if (ringtoneAttachmentId) void prime(ringtoneAttachmentId).catch(() => undefined);
        if (holdAttachmentId) void prime(holdAttachmentId).catch(() => undefined);
        return { ringtoneAttachmentId, holdAttachmentId };
      } catch {
        return { ringtoneAttachmentId: '', holdAttachmentId: '' };
      }
    })();
  }
  return configPromise;
}

async function prime(attachmentId: string): Promise<string> {
  const cached = ringtoneCache.get(attachmentId);
  if (cached) return cached;
  // 用转码后的 mp3（96kbps 单声道），比原文件小一个数量级
  const blob = await attachmentsApi.ringtoneBlob(attachmentId);
  const url = URL.createObjectURL(blob);
  ringtoneCache.set(attachmentId, url);
  return url;
}

// ── AudioContext 解锁（复制 NotificationCenter 范式） ─────────
let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  try {
    const AudioCtx =
      window.AudioContext
      || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!audioCtx || audioCtx.state === 'closed') {
      audioCtx = new AudioCtx();
    }
    return audioCtx;
  } catch {
    return null;
  }
}

/** 复用 context 时先尝试恢复（用户之前点过页面就能成功） */
function resumeAudioContext(ctx: AudioContext): void {
  if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
}

// 首次点击/按键时解锁音频，之后通话铃才能真的响
try {
  const unlock = () => {
    const ctx = getAudioContext();
    if (ctx) resumeAudioContext(ctx);
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
} catch {
  /* 忽略 */
}

// ── 呼入/呼出等待铃声（循环） ─────────────────────────────────
let ringAudio: HTMLAudioElement | null = null;
let ringTimer: number | null = null;
let ringOscillator: OscillatorNode | null = null;
let ringGain: GainNode | null = null;
let ringRequest = 0;

/** 合成柔和双音循环（无自定义铃声时的默认回铃/振铃音） */
function startSyntheticRingtone(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  resumeAudioContext(ctx);
  const playChime = () => {
    if (!ctx || ctx.state === 'closed') return;
    resumeAudioContext(ctx);
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      const now = ctx.currentTime;
      // 柔和的双音：440Hz → 560Hz，短促渐弱
      osc.frequency.setValueAtTime(440, now);
      osc.frequency.setValueAtTime(560, now + 0.35);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.22, now + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.8);
      osc.start(now);
      osc.stop(now + 0.8);
      osc.addEventListener('ended', () => {
        osc.disconnect();
        gain.disconnect();
      }, { once: true });
    } catch {
      /* 忽略 */
    }
  };
  playChime();
  ringTimer = window.setInterval(playChime, 2500);
}

/** 开始循环播放呼入/呼出等待铃声；返回停止函数 */
export function startRingtone(reason = 'ring'): () => void {
  stopRingtone('restart');
  const requestId = ++ringRequest;
  recordEvent('start', reason);
  void prefetchCallSounds().then(({ ringtoneAttachmentId }) => {
    if (requestId !== ringRequest) return; // 期间已被停止
    if (!ringtoneAttachmentId) {
      startSyntheticRingtone();
      return;
    }
    const cached = ringtoneCache.get(ringtoneAttachmentId);
    if (cached) {
      playRingAudio(cached, requestId);
      return;
    }
    // 未预下载好就直接用合成铃声兜底，下载完成后下一次来电生效
    startSyntheticRingtone();
    void prime(ringtoneAttachmentId).catch(() => undefined);
  });
  return () => stopRingtone('returned-stop');
}

function playRingAudio(url: string, requestId: number): void {
  try {
    const audio = new Audio(url);
    audio.loop = true;
    ringAudio = audio;
    void audio.play().catch(() => {
      if (requestId === ringRequest) startSyntheticRingtone();
    });
  } catch {
    startSyntheticRingtone();
  }
}

/** 停止等待铃声 */
export function stopRingtone(reason = 'stop'): void {
  ringRequest += 1;
  if (ringTimer != null) {
    window.clearInterval(ringTimer);
    ringTimer = null;
  }
  if (ringAudio) {
    ringAudio.pause();
    ringAudio.currentTime = 0;
    ringAudio = null;
  }
  if (ringOscillator) {
    try {
      ringOscillator.stop();
    } catch {
      /* 可能已结束 */
    }
    ringOscillator.disconnect();
    ringOscillator = null;
  }
  if (ringGain) {
    ringGain.disconnect();
    ringGain = null;
  }
  recordEvent('stop', reason);
}

// ── 呼叫保持提示音（单次） ───────────────────────────────────
/** 播放保持提示音一次（无自定义时合成短促双哔） */
export function playHoldTone(): void {
  recordEvent('playHold', 'hold');
  void prefetchCallSounds().then(({ holdAttachmentId }) => {
    if (holdAttachmentId) {
      const cached = ringtoneCache.get(holdAttachmentId);
      if (cached) {
        try {
          const audio = new Audio(cached);
          void audio.play().catch(() => playSyntheticHoldTone());
        } catch {
          playSyntheticHoldTone();
        }
        return;
      }
      void prime(holdAttachmentId)
        .then((url) => {
          try {
            const audio = new Audio(url);
            void audio.play().catch(() => playSyntheticHoldTone());
          } catch {
            playSyntheticHoldTone();
          }
        })
        .catch(() => playSyntheticHoldTone());
      return;
    }
    playSyntheticHoldTone();
  });
}

function playSyntheticHoldTone(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    resumeAudioContext(ctx);
    const now = ctx.currentTime;
    // 短促双哔：880Hz 两声
    for (const offset of [0, 0.18]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.frequency.setValueAtTime(880, now + offset);
      gain.gain.setValueAtTime(0.001, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.18, now + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.14);
      osc.start(now + offset);
      osc.stop(now + offset + 0.14);
      osc.addEventListener('ended', () => {
        osc.disconnect();
        gain.disconnect();
      }, { once: true });
    }
  } catch {
    /* 浏览器可能拦截未交互页面的音频 */
  }
}
