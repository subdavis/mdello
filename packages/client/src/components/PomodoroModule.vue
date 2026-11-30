<script setup lang="ts">
import { computed, ref } from 'vue';
import { useBoard } from '../composables/useBoard';
import { formatCountdown, usePomodoro } from '../composables/usePomodoro';
import IconGlyph from './IconGlyph.vue';

const board = useBoard();
const pomodoro = usePomodoro();

const settingsOpen = ref(false);
const draftFocus = ref(board.pomodoro.value.focus);
const draftBreak = ref(board.pomodoro.value.break);
const saving = ref(false);
const saveFailed = ref(false);

const editable = computed(
  () => board.access.value.state === 'ready' && board.configReady.value && !board.locked.value,
);

const displayTime = computed(() =>
  pomodoro.running.value
    ? pomodoro.formattedRemaining.value
    : formatCountdown(board.pomodoro.value.focus * 60_000),
);

const dotsLabel = computed(() => {
  const count = pomodoro.completedFocusCount.value;
  return `${count} completed focus ${count === 1 ? 'session' : 'sessions'}`;
});

function toggleSettings(): void {
  if (!settingsOpen.value) {
    draftFocus.value = board.pomodoro.value.focus;
    draftBreak.value = board.pomodoro.value.break;
    saveFailed.value = false;
  }
  settingsOpen.value = !settingsOpen.value;
}

async function saveSettings(): Promise<void> {
  if (!editable.value || saving.value) return;
  const focus = Math.max(1, Math.round(Number(draftFocus.value) || 0));
  const breakMinutes = Math.max(1, Math.round(Number(draftBreak.value) || 0));

  saving.value = true;
  const ok = await board.savePomodoro({ focus, break: breakMinutes });
  saving.value = false;
  saveFailed.value = !ok;
  if (ok) settingsOpen.value = false;
}
</script>

<template>
  <section class="column pomodoro-module" aria-label="Pomodoro timer">
    <header class="pomodoro-head">
      <h2>Pomodoro</h2>
      <span
        v-if="pomodoro.mode.value"
        class="pomodoro-badge"
        :class="`is-${pomodoro.mode.value}`"
      >
        {{ pomodoro.mode.value === 'focus' ? 'Focus' : 'Break' }}
      </span>
      <button
        type="button"
        class="icon-button pomodoro-settings-toggle"
        :title="settingsOpen ? 'Close timer settings' : 'Timer settings'"
        :aria-expanded="settingsOpen"
        @click="toggleSettings"
      >
        <IconGlyph :name="settingsOpen ? 'close' : 'sliders'" aria-hidden="true" />
      </button>
    </header>

    <form v-if="settingsOpen" class="pomodoro-settings" @submit.prevent="saveSettings">
      <label class="pomodoro-field">
        <span>Focus (min)</span>
        <input
          v-model.number="draftFocus"
          type="number"
          min="1"
          step="1"
          required
          :disabled="!editable || saving"
        />
      </label>
      <label class="pomodoro-field">
        <span>Break (min)</span>
        <input
          v-model.number="draftBreak"
          type="number"
          min="1"
          step="1"
          required
          :disabled="!editable || saving"
        />
      </label>
      <div class="pomodoro-field">
        <span>Completed</span>
        <div class="pomodoro-stepper">
          <button
            type="button"
            aria-label="Decrease completed focus count"
            :disabled="pomodoro.completedFocusCount.value === 0"
            @click="pomodoro.setCompletedFocusCount(pomodoro.completedFocusCount.value - 1)"
          >
            −
          </button>
          <span class="pomodoro-stepper-value">{{ pomodoro.completedFocusCount.value }}</span>
          <button
            type="button"
            aria-label="Increase completed focus count"
            @click="pomodoro.setCompletedFocusCount(pomodoro.completedFocusCount.value + 1)"
          >
            +
          </button>
        </div>
      </div>
      <p v-if="saveFailed" class="pomodoro-error">Could not save timer settings.</p>
      <div class="pomodoro-actions">
        <button type="submit" class="primary" :disabled="!editable || saving">
          {{ saving ? 'Saving…' : 'Save' }}
        </button>
        <button type="button" @click="settingsOpen = false">Cancel</button>
      </div>
    </form>

    <template v-else>
      <div class="pomodoro-clock" :class="{ 'is-running': pomodoro.running.value }">
        {{ displayTime }}
      </div>
      <div v-if="pomodoro.running.value" class="pomodoro-actions">
        <button type="button" class="pomodoro-abort" @click="pomodoro.abort()">Abort</button>
      </div>
      <div v-else class="pomodoro-actions">
        <button
          type="button"
          class="primary"
          @click="pomodoro.start('focus', board.pomodoro.value.focus)"
        >
          Start focus
        </button>
        <button type="button" @click="pomodoro.start('break', board.pomodoro.value.break)">
          Start break
        </button>
      </div>
    </template>

    <div
      v-if="pomodoro.completedFocusCount.value > 0"
      class="pomodoro-dots"
      role="status"
      :aria-label="dotsLabel"
      :title="dotsLabel"
    >
      <span
        v-for="n in pomodoro.completedFocusCount.value"
        :key="n"
        class="pomodoro-dot"
        aria-hidden="true"
      />
    </div>
  </section>
</template>

<style src="../styles/PomodoroModule.css"></style>
