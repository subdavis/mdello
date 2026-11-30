<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch, watchEffect } from 'vue';
import Board from './components/Board.vue';
import BoardSwitcher from './components/BoardSwitcher.vue';
import CompanionStatus from './components/CompanionStatus.vue';
import FocusToggle from './components/FocusToggle.vue';
import Overlay from './components/Overlay.vue';
import SettingsDialog from './components/SettingsDialog.vue';
import Toast from './components/Toast.vue';
import { useBoard } from './composables/useBoard';
import { useFocus } from './composables/useFocus';
import { isMarkdownFile, useMarkdownImport } from './composables/useMarkdownImport';
import { usePomodoro } from './composables/usePomodoro';
import { showToast } from './composables/useToast';

const board = useBoard();
const focus = useFocus();
const markdownImport = useMarkdownImport();
const pomodoro = usePomodoro();
const pomodoroDismissButton = ref<HTMLButtonElement | null>(null);

watch(pomodoro.completedMode, async (completed) => {
  if (!completed) return;
  await nextTick();
  pomodoroDismissButton.value?.focus();
});

const addingColumn = ref(false);
const draftColumn = ref('');
const columnInput = ref<HTMLInputElement | null>(null);
const switching = ref(false);
const settingsOpen = ref(false);
const searchOpen = ref(false);
const searchFocusRequest = ref(0);

function openSearch(): void {
  searchOpen.value = true;
  searchFocusRequest.value += 1;
}

async function startAddingColumn(): Promise<void> {
  addingColumn.value = true;
  draftColumn.value = '';
  await nextTick();
  columnInput.value?.focus();
}

async function submitColumn(): Promise<void> {
  const label = draftColumn.value.trim();
  draftColumn.value = '';
  addingColumn.value = false;
  if (label) await board.addColumn(label);
}

// Wallpaper lives on <body> so it stays put while the board scrolls sideways.
watchEffect(() => {
  const url = board.background.value;
  // CSS.escape-free quoting: a URL containing " or a newline is not one we can use.
  const safe = url && !/["\n\\]/.test(url) ? `url("${url}")` : '';
  document.body.style.setProperty('--board-bg', safe || 'none');
});

// Fallback when FileSystemObserver is unavailable: re-scan when the window regains focus.
async function onFocus(): Promise<void> {
  // A locked board polls for the lock instead: the other tab may have closed.
  if (board.locked.value) return board.retry();
  if (board.watching.value) return;
  await board.reload();
}

/** Card drags carry no files, so this never competes with the board's own drag handling. */
function isFileDrag(event: DragEvent): boolean {
  return event.dataTransfer?.types.includes('Files') ?? false;
}

function onDragover(event: DragEvent): void {
  if (!isFileDrag(event)) return;
  event.preventDefault();
  markdownImport.update(event.dataTransfer);
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
}

function onDragleave(event: DragEvent): void {
  if (event.relatedTarget === null) markdownImport.end();
}

/** An image dropped outside a column dropzone becomes the board wallpaper. */
async function onDrop(event: DragEvent): Promise<void> {
  if (!isFileDrag(event)) return;
  event.preventDefault();
  markdownImport.end();

  const file = event.dataTransfer?.files[0];
  if (!file || isMarkdownFile(file)) return;
  if (!file.type.startsWith('image/')) {
    showToast('Not an image');
    return;
  }

  if (await board.setBackground(file)) showToast('Background updated');
}

function onKeydown(event: KeyboardEvent): void {
  if (event.altKey || !(event.metaKey || event.ctrlKey)) return;
  const key = event.key.toLowerCase();
  // Ctrl/Cmd+F and Ctrl/Cmd+Shift+F both open board search instead of browser find.
  if (key === 'f' && board.access.value.state === 'ready' && !board.locked.value) {
    event.preventDefault();
    openSearch();
  } else if (key === 'p' && !event.shiftKey) {
    // The shortcut the panel imitates; on a board app, print is the lesser feature.
    event.preventDefault();
    switching.value = !switching.value;
  }
}

onMounted(async () => {
  await board.init();
  window.addEventListener('focus', onFocus);
  window.addEventListener('dragover', onDragover);
  window.addEventListener('dragleave', onDragleave);
  window.addEventListener('drop', onDrop);
  window.addEventListener('keydown', onKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('focus', onFocus);
  window.removeEventListener('dragover', onDragover);
  window.removeEventListener('dragleave', onDragleave);
  window.removeEventListener('drop', onDrop);
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <header class="topbar">
    <strong class="brand">🍺</strong>
    <button
      v-if="board.boardName.value"
      type="button"
      class="board-switch"
      title="Switch board (⌘P)"
      @click="switching = true"
    >
      {{ board.rootPath.value || board.boardName.value }}
    </button>
    <span class="spacer" />
    <span
      v-if="pomodoro.running.value"
      class="topbar-pomodoro"
      :class="`is-${pomodoro.mode.value}`"
      role="timer"
      aria-live="off"
    >
      <span class="topbar-pomodoro-dot" aria-hidden="true" />
      <span>{{ pomodoro.mode.value === 'focus' ? 'Timer' : 'Break' }}</span>
      <span class="topbar-pomodoro-time">{{ pomodoro.formattedRemaining.value }}</span>
    </span>
    <template v-if="board.access.value.state === 'ready' && !board.locked.value">
      <button type="button" title="Search cards (Ctrl+F)" @click="openSearch">Search</button>
      <form v-if="addingColumn" class="add-column-form" @submit.prevent="submitColumn">
        <input
          ref="columnInput"
          v-model="draftColumn"
          aria-label="New column name"
          placeholder="Column name"
          @blur="submitColumn"
          @keydown.esc="
            draftColumn = '';
            addingColumn = false;
          "
        />
      </form>
      <button v-else type="button" @click="startAddingColumn">Add column</button>
    </template>
    <button
      v-if="board.access.value.state === 'ready' && !board.locked.value"
      type="button"
      @click="board.reload()"
    >
      Refresh
    </button>
    <FocusToggle
      v-if="board.access.value.state === 'ready'"
      label="Focus"
      title="Show only focused cards"
      :active="focus.enabled.value"
      @click="focus.toggleMode()"
    />
    <CompanionStatus />
    <button v-if="board.access.value.state === 'ready'" type="button" @click="settingsOpen = true">
      Settings
    </button>
  </header>

  <p v-if="board.error.value" class="error">{{ board.error.value }}</p>

  <main>
    <p v-if="board.access.value.state === 'unsupported'" class="gate">
      mdello needs the File System Access API. Use Chrome.
    </p>

    <div v-else-if="board.access.value.state === 'none'" class="gate">
      <p>Pick a board folder containing <code>mdello.yml</code> and markdown cards.</p>
      <button type="button" class="primary" @click="board.pick()">Open folder…</button>
    </div>

    <div v-else-if="board.locked.value" class="gate">
      <p>
        <code>{{ board.boardName.value }}</code> is already open in another mdello tab.
        Only one tab may edit a board, so this one stays closed.
      </p>
      <button type="button" class="primary" @click="board.retry()">Try again</button>
    </div>

    <div v-else-if="board.access.value.state === 'needs-permission'" class="gate">
      <p>Reconnect <code>{{ board.boardName.value }}</code> to grant read/write access again.</p>
      <button type="button" class="primary" @click="board.grant()">Reconnect</button>
    </div>

    <Board
      v-else
      :search-open="searchOpen"
      :search-focus-request="searchFocusRequest"
      @close-search="searchOpen = false"
    />
  </main>

  <BoardSwitcher v-if="switching" @close="switching = false" />

  <SettingsDialog v-if="settingsOpen" @close="settingsOpen = false" />

  <Overlay
    v-if="pomodoro.completedMode.value"
    panel-class="pomodoro-complete"
    :label="pomodoro.completedMode.value === 'focus' ? 'Focus complete' : 'Break complete'"
    place="center"
    @escape="pomodoro.dismiss()"
  >
    <h2>
      {{ pomodoro.completedMode.value === 'focus' ? 'Focus complete!' : 'Break complete!' }}
    </h2>
    <p class="pomodoro-complete-message">
      {{
        pomodoro.completedMode.value === 'focus'
          ? `${pomodoro.completedMinutes.value}-minute focus session finished.`
          : `${pomodoro.completedMinutes.value}-minute break finished.`
      }}
    </p>
    <div class="pomodoro-complete-actions">
      <button
        ref="pomodoroDismissButton"
        type="button"
        class="primary"
        @click="pomodoro.dismiss()"
      >
        Dismiss
      </button>
    </div>
  </Overlay>

  <Toast />
</template>

<style scoped src="./styles/App.css"></style>
