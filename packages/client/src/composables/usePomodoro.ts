import { computed, readonly, ref } from 'vue';

export type PomodoroMode = 'focus' | 'break';

const TICK_MS = 250;
const STORAGE_KEY = 'mdello:pomodoro';
const COMPLETED_KEY = 'mdello:pomodoro-completed';

interface StoredTimer {
  mode: PomodoroMode;
  endsAt: number;
  minutes: number;
}

const mode = ref<PomodoroMode | null>(null);
const remainingMs = ref(0);
const completedFocusCount = ref(0);
const completedMode = ref<PomodoroMode | null>(null);
const completedMinutes = ref(0);

let endsAt = 0;
let activeMinutes = 0;
let ticker: ReturnType<typeof setInterval> | undefined;

export function formatCountdown(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function requestNotificationPermission(): void {
  if (typeof Notification === 'undefined' || Notification.permission !== 'default') return;
  try {
    void Promise.resolve(Notification.requestPermission()).catch(() => {});
  } catch {
    // Ignore environments where permission requests throw synchronously.
  }
}

function notifyComplete(finished: PomodoroMode, minutes: number): void {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const title = finished === 'focus' ? 'Focus complete!' : 'Break complete!';
  const body =
    finished === 'focus'
      ? `${minutes}-minute focus session finished.`
      : `${minutes}-minute break finished.`;

  const showWindowNotification = () => {
    try {
      const notification = new Notification(title, { body });
      notification.onclick = () => window.focus();
      notification.onerror = () =>
        console.warn('[pomodoro] Desktop notification failed to display');
    } catch (error) {
      console.warn('[pomodoro] Desktop notification error:', error);
    }
  };

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    void navigator.serviceWorker
      .getRegistration()
      .then((registration) => {
        if (registration?.active) return registration.showNotification(title, { body });
        showWindowNotification();
      })
      .catch(showWindowNotification);
    return;
  }

  showWindowNotification();
}

function readStoredTimer(): StoredTimer | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? 'null',
    ) as Partial<StoredTimer> | null;
    if (!raw || (raw.mode !== 'focus' && raw.mode !== 'break')) return null;
    if (typeof raw.endsAt !== 'number' || !Number.isFinite(raw.endsAt)) return null;
    if (typeof raw.minutes !== 'number' || !Number.isFinite(raw.minutes) || raw.minutes < 1)
      return null;
    return { mode: raw.mode, endsAt: raw.endsAt, minutes: Math.round(raw.minutes) };
  } catch {
    return null;
  }
}

function writeStoredTimer(timer: StoredTimer | null): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (timer) localStorage.setItem(STORAGE_KEY, JSON.stringify(timer));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore unavailable or full storage.
  }
}

function setCompletionBadge(active: boolean): void {
  if (typeof navigator === 'undefined') return;
  const nav = navigator as Navigator & {
    setAppBadge?: () => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };
  const fn = active ? nav.setAppBadge : nav.clearAppBadge;
  if (typeof fn !== 'function') return;
  try {
    void Promise.resolve(fn.call(nav)).catch(() => {});
  } catch {
    // Ignore environments that reject app badging.
  }
}

function readCompletedCount(): number {
  if (typeof localStorage === 'undefined') return 0;
  try {
    const raw = Number(localStorage.getItem(COMPLETED_KEY));
    return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 0;
  } catch {
    return 0;
  }
}

function writeCompletedCount(count: number): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(COMPLETED_KEY, String(count));
  } catch {
    // Ignore unavailable or full storage.
  }
}

function stopTicker(): void {
  if (ticker === undefined) return;
  clearInterval(ticker);
  ticker = undefined;
}

function complete(finished: PomodoroMode, minutes: number): void {
  stopTicker();
  mode.value = null;
  remainingMs.value = 0;
  endsAt = 0;
  writeStoredTimer(null);
  if (finished === 'focus') setCompletedFocusCount(completedFocusCount.value + 1);
  completedMinutes.value = minutes;
  completedMode.value = finished;
  setCompletionBadge(true);
  notifyComplete(finished, minutes);
}

function tick(): void {
  if (!mode.value) {
    stopTicker();
    return;
  }

  const left = Math.max(0, endsAt - Date.now());
  remainingMs.value = left;
  if (left > 0) return;

  complete(mode.value, activeMinutes);
}

export function restorePomodoro(): void {
  stopTicker();
  completedFocusCount.value = readCompletedCount();
  const stored = readStoredTimer();
  if (!stored) return;

  const left = Math.max(0, stored.endsAt - Date.now());
  if (left === 0) {
    complete(stored.mode, stored.minutes);
    return;
  }

  mode.value = stored.mode;
  activeMinutes = stored.minutes;
  endsAt = stored.endsAt;
  remainingMs.value = left;
  ticker = setInterval(tick, TICK_MS);
}

function start(nextMode: PomodoroMode, minutes: number): void {
  if (!Number.isFinite(minutes) || minutes < 1) return;
  requestNotificationPermission();
  stopTicker();
  const clamped = Math.round(minutes);
  const durationMs = clamped * 60_000;
  activeMinutes = clamped;
  mode.value = nextMode;
  remainingMs.value = durationMs;
  endsAt = Date.now() + durationMs;
  completedMode.value = null;
  setCompletionBadge(false);
  writeStoredTimer({ mode: nextMode, endsAt, minutes: clamped });
  ticker = setInterval(tick, TICK_MS);
}

function abort(): void {
  stopTicker();
  mode.value = null;
  remainingMs.value = 0;
  endsAt = 0;
  writeStoredTimer(null);
}

restorePomodoro();

function setCompletedFocusCount(count: number): void {
  const next = Number.isFinite(count) ? Math.max(0, Math.round(count)) : 0;
  completedFocusCount.value = next;
  writeCompletedCount(next);
}

function dismiss(): void {
  completedMode.value = null;
  setCompletionBadge(false);
}

const running = computed(() => mode.value !== null);
const formattedRemaining = computed(() => formatCountdown(remainingMs.value));

export function usePomodoro() {
  return {
    mode: readonly(mode),
    running,
    remainingMs: readonly(remainingMs),
    formattedRemaining,
    completedFocusCount: readonly(completedFocusCount),
    completedMode: readonly(completedMode),
    completedMinutes: readonly(completedMinutes),
    start,
    abort,
    dismiss,
    setCompletedFocusCount,
  };
}
