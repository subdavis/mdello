import assert from 'node:assert/strict';
import test from 'node:test';
import { formatCountdown, restorePomodoro, usePomodoro } from './usePomodoro.ts';

test('formatCountdown rounds partial seconds up to mm:ss', () => {
  assert.equal(formatCountdown(25 * 60_000), '25:00');
  assert.equal(formatCountdown(59_100), '01:00');
  assert.equal(formatCountdown(59_000), '00:59');
  assert.equal(formatCountdown(1), '00:01');
  assert.equal(formatCountdown(0), '00:00');
  assert.equal(formatCountdown(-500), '00:00');
});

test('completed focus timer increments dots and opens completion modal until dismissed', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  const pomodoro = usePomodoro();
  const before = pomodoro.completedFocusCount.value;

  pomodoro.start('focus', 2);
  assert.equal(pomodoro.running.value, true);
  assert.equal(pomodoro.mode.value, 'focus');
  assert.equal(pomodoro.formattedRemaining.value, '02:00');

  t.mock.timers.tick(60_000);
  assert.equal(pomodoro.formattedRemaining.value, '01:00');

  t.mock.timers.tick(60_000);
  assert.equal(pomodoro.running.value, false);
  assert.equal(pomodoro.completedFocusCount.value, before + 1);
  assert.equal(pomodoro.completedMode.value, 'focus');
  assert.equal(pomodoro.completedMinutes.value, 2);

  pomodoro.dismiss();
  assert.equal(pomodoro.completedMode.value, null);
});

test('completed break timer opens completion modal without adding a focus dot', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  const pomodoro = usePomodoro();
  const before = pomodoro.completedFocusCount.value;

  pomodoro.start('break', 1);
  t.mock.timers.tick(60_000);

  assert.equal(pomodoro.running.value, false);
  assert.equal(pomodoro.completedFocusCount.value, before);
  assert.equal(pomodoro.completedMode.value, 'break');

  pomodoro.dismiss();
});

test('aborting a focus timer does not add a dot or open the completion modal', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  const pomodoro = usePomodoro();
  const before = pomodoro.completedFocusCount.value;

  pomodoro.start('focus', 5);
  t.mock.timers.tick(30_000);
  pomodoro.abort();

  assert.equal(pomodoro.running.value, false);
  assert.equal(pomodoro.mode.value, null);
  assert.equal(pomodoro.completedFocusCount.value, before);
  assert.equal(pomodoro.completedMode.value, null);

  t.mock.timers.tick(5 * 60_000);
  assert.equal(pomodoro.completedFocusCount.value, before);
  assert.equal(pomodoro.completedMode.value, null);
});

test('requests notification permission on start and notifies on completion', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  const pomodoro = usePomodoro();
  const originalNotification = globalThis.Notification;
  let permission: NotificationPermission = 'default';
  let permissionRequests = 0;
  const sent: Array<{ title: string; options?: NotificationOptions }> = [];

  class FakeNotification {
    static get permission(): NotificationPermission {
      return permission;
    }

    static async requestPermission(): Promise<NotificationPermission> {
      permissionRequests += 1;
      permission = 'granted';
      return permission;
    }

    constructor(title: string, options?: NotificationOptions) {
      sent.push({ title, options });
    }
  }

  Object.assign(globalThis, { Notification: FakeNotification });
  try {
    pomodoro.start('focus', 1);
    assert.equal(permissionRequests, 1);

    t.mock.timers.tick(60_000);
    assert.deepEqual(sent, [
      { title: 'Focus complete!', options: { body: '1-minute focus session finished.' } },
    ]);
    pomodoro.dismiss();

    // Already granted: starting again should not re-prompt.
    pomodoro.start('break', 1);
    assert.equal(permissionRequests, 1);
    pomodoro.abort();
    assert.equal(sent.length, 1);
  } finally {
    if (originalNotification === undefined) {
      Reflect.deleteProperty(globalThis, 'Notification');
    } else {
      Object.assign(globalThis, { Notification: originalNotification });
    }
  }
});

test('persists running timer in localStorage and restores across reloads', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  const pomodoro = usePomodoro();
  const originalStorage = globalThis.localStorage;
  const store = new Map<string, string>();
  Object.assign(globalThis, {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    },
  });

  try {
    pomodoro.start('focus', 5);
    const saved = store.get('mdello:pomodoro');
    assert.ok(saved, 'running timer is written to localStorage');

    // Simulate reload: clear in-memory timer, restore from saved localStorage after 2 minutes.
    pomodoro.abort();
    assert.equal(store.has('mdello:pomodoro'), false, 'abort clears localStorage');

    store.set('mdello:pomodoro', saved);
    t.mock.timers.tick(2 * 60_000);
    restorePomodoro();

    assert.equal(pomodoro.running.value, true);
    assert.equal(pomodoro.mode.value, 'focus');
    assert.equal(pomodoro.formattedRemaining.value, '03:00');

    // Finish the restored timer and verify storage is cleared.
    t.mock.timers.tick(3 * 60_000);
    assert.equal(pomodoro.running.value, false);
    assert.equal(pomodoro.completedMode.value, 'focus');
    assert.equal(store.has('mdello:pomodoro'), false);
    assert.equal(
      store.get('mdello:pomodoro-completed'),
      String(pomodoro.completedFocusCount.value),
    );
    pomodoro.dismiss();

    // Adjusting completed count persists and clamps at 0.
    pomodoro.setCompletedFocusCount(3);
    assert.equal(store.get('mdello:pomodoro-completed'), '3');
    pomodoro.setCompletedFocusCount(-2);
    assert.equal(pomodoro.completedFocusCount.value, 0);
    assert.equal(store.get('mdello:pomodoro-completed'), '0');

    store.set('mdello:pomodoro-completed', '4');
    restorePomodoro();
    assert.equal(pomodoro.completedFocusCount.value, 4);
  } finally {
    if (originalStorage === undefined) {
      Reflect.deleteProperty(globalThis, 'localStorage');
    } else {
      Object.assign(globalThis, { localStorage: originalStorage });
    }
  }
});

test('sets app badge on completion and clears it on dismiss', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  const pomodoro = usePomodoro();
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const calls: string[] = [];

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      setAppBadge: async () => void calls.push('set'),
      clearAppBadge: async () => void calls.push('clear'),
    },
  });

  try {
    pomodoro.start('focus', 1);
    t.mock.timers.tick(60_000);
    assert.deepEqual(calls, ['clear', 'set']);

    pomodoro.dismiss();
    assert.deepEqual(calls, ['clear', 'set', 'clear']);
  } finally {
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
});
