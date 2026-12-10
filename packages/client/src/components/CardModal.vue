<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useBoard } from '../composables/useBoard';
import {
  subscribeUrlEnrichments,
  type UrlEnrichment,
  useCompanion,
  useOrchestratorStatus,
  useGitHubEnabled,
  useLinkEnrichment,
  useJiraEnabled,
} from '../composables/useCompanion';
import { useMarkdownImport } from '../composables/useMarkdownImport';
import { showToast } from '../composables/useToast';
import { formatRelativeStamp, formatStamp } from '../format';
import { useNow } from '../composables/useNow';
import type { CardAttachment } from '../fs/attachments';
import { type Card, triageSources as readTriageSources } from '../fs/board';
import { acknowledgeTriage } from '../composables/useTriageSeen';
import { markdownOutline, renderMarkdown, setTaskChecked } from '../markdown';
import type { GitHubLinkDetails, JiraLinkDetails } from '../references';
import Agents from './Agents.vue';
import DispatchDialog from './DispatchDialog.vue';
import GitHubReferenceBadge from './GitHubReferenceBadge.vue';
import JiraReferenceBadge from './JiraReferenceBadge.vue';
import IconGlyph from './IconGlyph.vue';
import { useFocus } from '../composables/useFocus';
import FocusToggle from './FocusToggle.vue';
import MarkdownEditor from './MarkdownEditor.vue';
import MarkdownOutline from './MarkdownOutline.vue';
import Overlay from './Overlay.vue';
import TagEditor from './TagEditor.vue';
import { useBoardExtras } from '../composables/useCardExtras.ts';

const props = defineProps<{ card: Card }>();
const emit = defineEmits<{ close: [] }>();
const now = useNow();

const MODAL_WIDTH_KEY = 'mdello.cardModalWidth';
const DEFAULT_MODAL_WIDTH = 1000;
const MIN_MODAL_WIDTH = 360;
const SIDEBAR_WIDTH_KEY = 'mdello.cardSidebarWidth';
const MIN_SIDEBAR_WIDTH = 140;
const DEFAULT_SIDEBAR_WIDTH = 300;
const MIN_BODY_WIDTH = 200;
const DEFAULT_VISIBLE_REFERENCES = 6;

function storedModalWidth(): number {
  const stored = Number(localStorage.getItem(MODAL_WIDTH_KEY));
  return Number.isFinite(stored) && stored >= MIN_MODAL_WIDTH ? stored : DEFAULT_MODAL_WIDTH;
}

function storedSidebarWidth(): number {
  const stored = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
  return Number.isFinite(stored) && stored >= MIN_SIDEBAR_WIDTH ? stored : DEFAULT_SIDEBAR_WIDTH;
}

const board = useBoard();
const markdownImport = useMarkdownImport();
const editing = ref(false);
const focus = useFocus();
const editor = ref<InstanceType<typeof MarkdownEditor> | null>(null);
/** Width with the sidebar; an empty card drops the sidebar's share so its body width holds. */
const modalWidth = ref(storedModalWidth());
const sidebarWidth = ref(storedSidebarWidth());
const hiddenSidebarWidth = computed(() =>
  hasSidebar.value
    ? 0
    : Math.min(sidebarWidth.value, Math.max(MIN_SIDEBAR_WIDTH, modalWidth.value - MIN_BODY_WIDTH)),
);
const modalStyle = computed(() => ({ width: `${modalWidth.value - hiddenSidebarWidth.value}px` }));
const workspaceStyle = computed(() => ({ '--card-sidebar-width': `${sidebarWidth.value}px` }));
const githubEnabled = useGitHubEnabled();
const linkEnrichment = useLinkEnrichment();
const jiraEnabled = useJiraEnabled();
const githubLinks = ref<GitHubLinkDetails[]>([]);
const jiraLinks = ref<JiraLinkDetails[]>([]);
const githubLinksByUrl = computed(() => new Map(githubLinks.value.map((link) => [link.url, link])));
const jiraLinksByUrl = computed(() => new Map(jiraLinks.value.map((link) => [link.url, link])));
/** Oldest provider answer across enriched references, i.e. worst-case staleness. */
const enrichedAt = ref<string>();
const preview = ref<HTMLElement | null>(null);
const outline = computed(() => markdownOutline(props.card.body));
const associations = useCompanion(board.rootPath, props.card);
const triageSources = computed(() => readTriageSources(props.card));
acknowledgeTriage(props.card.id);
const hasSidebar = computed(
  () =>
    triageSources.value.length > 0 ||
    (board.companionEnabled.value && associations.value.length > 0) ||
    props.card.references.length > 0 ||
    outline.value.length > 0,
);
const rendered = computed(() => renderMarkdown(props.card.body || '_No description_'));
const showAllReferences = ref(false);
const visibleReferences = computed(() =>
  showAllReferences.value
    ? props.card.references
    : props.card.references.slice(0, DEFAULT_VISIBLE_REFERENCES),
);
const hiddenReferenceCount = computed(() =>
  Math.max(0, props.card.references.length - visibleReferences.value.length),
);
const enrichedReferences = computed(() =>
  visibleReferences.value.map((reference) => ({
    ...reference,
    github: githubLinksByUrl.value.get(reference.url),
    jira: jiraLinksByUrl.value.get(reference.url),
  })),
);
const { fullPath, clipboardPath } = useBoardExtras(board, props.card.name);
/** Undefined until `path` is filled in inside the board's mdello.yml. */
const editorLink = computed(() => board.cardUrl(props.card));
const orchestratorStatus = useOrchestratorStatus();
const dispatchOpen = ref(false);

interface LoadedAttachment extends CardAttachment {
  url: string;
  size: number;
  image: boolean;
}

const loadedAttachments = ref<LoadedAttachment[]>([]);
const openImage = ref<LoadedAttachment | null>(null);
const draggingFiles = ref(false);
let attachmentLoad = 0;
let closeLinkStream: () => void = () => undefined;

function isGitHubEnrichment(
  enrichment: UrlEnrichment,
): enrichment is UrlEnrichment & GitHubLinkDetails {
  return enrichment.provider === 'github';
}

function isJiraEnrichment(
  enrichment: UrlEnrichment,
): enrichment is UrlEnrichment & JiraLinkDetails {
  return enrichment.provider === 'jira';
}

watch(
  () => props.card.id,
  () => {
    showAllReferences.value = false;
  },
);

watch(
  [
    githubEnabled,
    linkEnrichment,
    jiraEnabled,
    () => visibleReferences.value.map((reference) => reference.url).join('\n'),
  ],
  () => {
    closeLinkStream();
    const urls = visibleReferences.value
      .filter(
        (reference) =>
          (githubEnabled.value &&
            linkEnrichment.value &&
            reference.kind === 'git' &&
            /^https:\/\/(?:www\.)?github\.com\//.test(reference.url)) ||
          (jiraEnabled.value && linkEnrichment.value && reference.kind === 'jira'),
      )
      .map((reference) => reference.url);
    const urlSet = new Set(urls);
    githubLinks.value = githubLinks.value.filter((link) => urlSet.has(link.url));
    jiraLinks.value = jiraLinks.value.filter((link) => urlSet.has(link.url));
    if (urls.length === 0) enrichedAt.value = undefined;
    closeLinkStream = subscribeUrlEnrichments(urls, (enrichments) => {
      githubLinks.value = enrichments.filter(isGitHubEnrichment);
      jiraLinks.value = enrichments.filter(isJiraEnrichment);
      enrichedAt.value = enrichments
        .map((enrichment) => enrichment.fetchedAt)
        .filter((stamp): stamp is string => Boolean(stamp))
        .sort()[0];
    });
  },
  { immediate: true },
);

function revokeAttachments(): void {
  for (const attachment of loadedAttachments.value) URL.revokeObjectURL(attachment.url);
  loadedAttachments.value = [];
}

function imageFile(attachment: CardAttachment, file: File): boolean {
  const type = file.type || attachment.type;
  return (
    type.startsWith('image/') || /\.(?:avif|bmp|gif|jpe?g|png|svg|webp)$/i.test(attachment.name)
  );
}

async function loadAttachments(): Promise<void> {
  const load = ++attachmentLoad;
  const next: LoadedAttachment[] = [];
  for (const attachment of props.card.attachments) {
    const file = await board.attachmentFile(attachment);
    if (!file) continue;
    next.push({
      ...attachment,
      url: URL.createObjectURL(file),
      size: file.size,
      image: imageFile(attachment, file),
    });
  }

  if (load !== attachmentLoad) {
    for (const attachment of next) URL.revokeObjectURL(attachment.url);
    return;
  }
  revokeAttachments();
  loadedAttachments.value = next;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isFileDrag(event: DragEvent): boolean {
  return event.dataTransfer?.types.includes('Files') ?? false;
}

function onDragover(event: DragEvent): void {
  if (!isFileDrag(event)) return;
  event.preventDefault();
  markdownImport.end();
  draggingFiles.value = true;
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
}

function onDragleave(event: DragEvent): void {
  const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect();
  const outside =
    event.clientX <= bounds.left ||
    event.clientX >= bounds.right ||
    event.clientY <= bounds.top ||
    event.clientY >= bounds.bottom;
  if (outside) draggingFiles.value = false;
}

async function onDrop(event: DragEvent): Promise<void> {
  if (!isFileDrag(event)) return;
  event.preventDefault();
  markdownImport.end();
  draggingFiles.value = false;
  const files = [...(event.dataTransfer?.files ?? [])];
  const added = await board.addAttachments(props.card, files);
  if (added) showToast(`Attached ${added} file${added === 1 ? '' : 's'}`);
}

async function removeAttachment(attachment: LoadedAttachment): Promise<void> {
  if (await board.removeAttachment(props.card, attachment)) {
    if (openImage.value?.file === attachment.file) openImage.value = null;
    showToast(`Removed ${attachment.name}`);
  }
}

watch(
  () => props.card.attachments.map((attachment) => attachment.file).join('\n'),
  () => void loadAttachments(),
  { immediate: true },
);

onBeforeUnmount(() => {
  attachmentLoad += 1;
  closeLinkStream();
  revokeAttachments();
});

async function copyPath(): Promise<void> {
  await navigator.clipboard.writeText(clipboardPath.value);
  showToast('Copied path');
}

/** Double-clicked block elements carry a data-line attribute, see markdown.ts. */
function lineFromEvent(event: MouseEvent): number {
  const el = (event.target as HTMLElement).closest<HTMLElement>('[data-line]');
  return Number(el?.dataset.line ?? 0);
}

async function startEditing(event?: MouseEvent): Promise<void> {
  if ((event?.target as HTMLElement | undefined)?.closest('.task-list-item-checkbox')) return;

  editing.value = true;
  await nextTick();
  await editor.value?.focus(event ? lineFromEvent(event) : 0);
}

function navigateToHeading(line: number): void {
  if (editing.value) {
    editor.value?.focus(line);
    return;
  }
  const heading = preview.value?.querySelector<HTMLElement>(
    `:is(h1, h2, h3, h4, h5, h6)[data-line="${line}"]`,
  );
  heading?.scrollIntoView({ block: 'start' });
}

function setTaskFromPreview(event: Event): void {
  const checkbox = event.target;
  if (!(checkbox instanceof HTMLInputElement) || !checkbox.matches('.task-list-item-checkbox')) {
    return;
  }

  const line = Number(checkbox.dataset.taskLine);
  const updated = setTaskChecked(props.card.body, line, checkbox.checked);
  if (updated === props.card.body) return;

  props.card.body = updated;
  board.queueSave(props.card);
}

async function save(): Promise<void> {
  editing.value = false;
  await board.flushCard(props.card);
}

async function close(): Promise<void> {
  await board.flushCard(props.card);
  emit('close');
}

function startResizing(event: PointerEvent, side: 'left' | 'right'): void {
  if (event.button !== 0) return;

  const handle = event.currentTarget as HTMLElement;
  const panel = handle.closest<HTMLElement>('.modal');
  if (!panel) return;

  event.preventDefault();
  handle.setPointerCapture(event.pointerId);
  const startX = event.clientX;
  const startWidth = panel.getBoundingClientRect().width;
  const direction = side === 'right' ? 1 : -1;

  const onPointerMove = (moveEvent: PointerEvent): void => {
    const requestedWidth = startWidth + (moveEvent.clientX - startX) * direction * 2;
    const viewportWidth = Math.max(MIN_MODAL_WIDTH, window.innerWidth - 24);
    const width = Math.round(Math.min(viewportWidth, Math.max(MIN_MODAL_WIDTH, requestedWidth)));
    modalWidth.value = hasSidebar.value ? width : width + sidebarWidth.value;
  };

  const finish = (): void => {
    handle.removeEventListener('pointermove', onPointerMove);
    handle.removeEventListener('pointerup', finish);
    handle.removeEventListener('pointercancel', finish);
    localStorage.setItem(MODAL_WIDTH_KEY, String(modalWidth.value));
  };

  handle.addEventListener('pointermove', onPointerMove);
  handle.addEventListener('pointerup', finish);
  handle.addEventListener('pointercancel', finish);
}

function resizeSidebar(handle: HTMLElement, requestedWidth: number): void {
  const workspace = handle.closest<HTMLElement>('.modal-workspace');
  if (!workspace) return;
  const maxWidth = Math.max(MIN_SIDEBAR_WIDTH, workspace.clientWidth - MIN_BODY_WIDTH);
  sidebarWidth.value = Math.round(Math.min(maxWidth, Math.max(MIN_SIDEBAR_WIDTH, requestedWidth)));
}

function persistSidebarWidth(): void {
  localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidth.value));
}

function startSidebarResizing(event: PointerEvent): void {
  if (event.button !== 0) return;
  const handle = event.currentTarget as HTMLElement;
  const sidebar = handle.closest<HTMLElement>('.card-sidebar');
  if (!sidebar) return;

  event.preventDefault();
  handle.focus();
  handle.setPointerCapture(event.pointerId);
  const startX = event.clientX;
  const startWidth = sidebar.getBoundingClientRect().width;

  const onPointerMove = (moveEvent: PointerEvent): void => {
    resizeSidebar(handle, startWidth + (moveEvent.clientX - startX));
  };
  const finish = (): void => {
    handle.removeEventListener('pointermove', onPointerMove);
    handle.removeEventListener('lostpointercapture', finish);
    persistSidebarWidth();
  };

  handle.addEventListener('pointermove', onPointerMove);
  handle.addEventListener('lostpointercapture', finish);
}

function resizeSidebarWithKeyboard(event: KeyboardEvent, delta: number): void {
  const handle = event.currentTarget as HTMLElement;
  const sidebar = handle.closest<HTMLElement>('.card-sidebar');
  if (!sidebar) return;
  resizeSidebar(handle, sidebar.getBoundingClientRect().width + delta);
  persistSidebarWidth();
}

/** Escape leaves the editor first, so it takes two presses to close a modal mid-edit. */
function onEscape(): void {
  if (editing.value) void save();
  else void close();
}
</script>

<template>
  <Overlay :panel-style="modalStyle" panel-class="modal" label="Card" @close="close" @escape="onEscape">
    <div
      class="modal-drop-surface"
      @dragover.stop="onDragover"
      @dragleave.stop="onDragleave"
      @drop.stop="onDrop"
    >
    <div class="modal-resize-handle modal-resize-handle-left" @pointerdown="startResizing($event, 'left')" />
    <div class="modal-resize-handle modal-resize-handle-right" @pointerdown="startResizing($event, 'right')" />

    <div class="modal-workspace" :class="{ 'no-sidebar': !hasSidebar }" :style="workspaceStyle">
      <div class="card-main">
        <header class="modal-head">
          <input
            class="modal-title"
            aria-label="Card title"
            :value="card.title"
            @input="
              card.title = ($event.target as HTMLInputElement).value;
              board.queueSave(card);
            "
          />
          <button type="button" class="icon-button" title="Close" aria-label="Close card" @click="close">
            <IconGlyph name="close" aria-hidden="true" />
          </button>
        </header>

        <dl class="meta">
          <dt>File</dt>
          <dd>
            <button type="button" class="path copyable-details" title="Click to copy path" @click="copyPath">
              {{ fullPath }}
            </button>
          </dd>
          <dt>Labels</dt>
          <dd><TagEditor :card="card" /></dd>
        </dl>

        <section class="card-content">
          <div v-if="draggingFiles" class="attachment-dropzone">
            <strong>Drop files to attach</strong>
          </div>
          <template v-else>
            <div v-if="loadedAttachments.length" class="attachments" aria-label="Attachments">
              <article
                v-for="attachment in loadedAttachments"
                :key="attachment.file"
                class="attachment"
              >
                <button
                  type="button"
                  class="icon-button icon-button--small attachment-remove"
                  :title="`Remove ${attachment.name}`"
                  aria-label="Remove attachment"
                  draggable="false"
                  @pointerdown.stop
                  @dragstart.stop.prevent
                  @click.stop="removeAttachment(attachment)"
                >
                  <IconGlyph name="close" aria-hidden="true" />
                </button>
                <button
                  v-if="attachment.image"
                  type="button"
                  class="attachment-image"
                  :title="`Open ${attachment.name}`"
                  @click="openImage = attachment"
                >
                  <img :src="attachment.url" :alt="attachment.name" />
                </button>
                <a
                  v-else
                  class="attachment-file"
                  :href="attachment.url"
                  target="_blank"
                  rel="noopener noreferrer"
                  :title="`Open ${attachment.name}`"
                >
                  <IconGlyph name="paperclip" class="attachment-file-icon" aria-hidden="true" />
                  <strong>{{ attachment.name }}</strong>
                  <small>{{ formatSize(attachment.size) }}</small>
                </a>
                <span class="attachment-caption" :title="attachment.name">{{ attachment.name }}</span>
              </article>
            </div>

            <MarkdownEditor
              v-if="editing"
              ref="editor"
              :model-value="card.body"
              @update:model-value="
                card.body = $event;
                board.queueSave(card);
              "
            />
            <!-- eslint-disable-next-line vue/no-v-html -- markdown-it runs with html: false -->
            <div
              v-else
              ref="preview"
              class="body markdown"
              title="Double-click to edit"
              @change="setTaskFromPreview"
              @dblclick="startEditing"
              v-html="rendered"
            />
          </template>
        </section>

        <footer class="modal-foot">
          <span class="save-state">{{ board.saveState.value }}</span>
          <FocusToggle
            label="Focus"
            title="Toggle focus for this card"
            :active="focus.isFocused(card.id)"
            @click="focus.toggleCard(card.id)"
          />
          <button
            v-if="board.companionEnabled.value"
            type="button"
            class="dispatch-button"
            :class="orchestratorStatus && `is-${orchestratorStatus}`"
            :disabled="orchestratorStatus !== 'idle'"
            :title="orchestratorStatus ? `Orchestrator ${orchestratorStatus}` : 'No orchestrator available'"
            @click="dispatchOpen = true"
          >
            Dispatch
          </button>
          <a
            v-if="editorLink"
            class="editor-link"
            :href="editorLink"
            :title="editorLink"
          >
            Open in {{ board.editorName.value }}
          </a>
          <button v-if="editing" type="button" class="primary" @click="save">Save</button>
          <button v-else type="button" @click="startEditing">Edit</button>
        </footer>
      </div>

      <aside v-if="hasSidebar" class="card-sidebar" aria-label="Card details">
        <button
          type="button"
          class="card-sidebar-resize-handle"
          aria-label="Resize sidebar"
          title="Drag to resize sidebar, or use the left and right arrow keys"
          @pointerdown="startSidebarResizing"
          @keydown.left.prevent="resizeSidebarWithKeyboard($event, -16)"
          @keydown.right.prevent="resizeSidebarWithKeyboard($event, 16)"
        />
        <div class="card-sidebar-content">
          <dl class="sidebar-meta">
            <template v-if="triageSources.length">
              <dt>Triage</dt>
              <dd class="sidebar-note">
                Still open in {{ triageSources.join(', ') }}.
              </dd>
            </template>
            <Agents :card="card" />
            <template v-if="card.references.length">
              <dt class="sidebar-heading">
                References
                <time
                  v-if="enrichedAt"
                  class="sidebar-heading-note"
                  :datetime="enrichedAt"
                  :title="`Last updated ${formatStamp(enrichedAt)}`"
                >updated {{ formatRelativeStamp(enrichedAt, now) }}</time>
              </dt>
              <dd>
                <div class="ref-row">
                  <template v-for="reference in enrichedReferences" :key="reference.url">
                    <GitHubReferenceBadge v-if="reference.github" :details="reference.github" />
                    <JiraReferenceBadge v-else-if="reference.jira" :details="reference.jira" />
                    <a
                      v-else
                      class="ref"
                      :href="reference.url"
                      target="_blank"
                      rel="noreferrer"
                      :title="reference.url"
                    >
                      <img class="ref-icon" :src="reference.icon" alt="" />
                      <span class="ref-label">{{ reference.label }}</span>
                    </a>
                  </template>
                  <button
                    v-if="card.references.length > DEFAULT_VISIBLE_REFERENCES"
                    type="button"
                    class="ref-toggle"
                    :aria-expanded="showAllReferences"
                    @click="showAllReferences = !showAllReferences"
                  >
                    {{ showAllReferences ? 'Show less' : `Show ${hiddenReferenceCount} more` }}
                  </button>
                </div>
              </dd>
            </template>
            <dt>History</dt>
            <dd>
              <table class="history-table">
                <tbody>
                  <tr>
                    <th scope="row">Created</th>
                    <td>{{ formatStamp(card.created) }}</td>
                  </tr>
                  <tr>
                    <th scope="row">Updated</th>
                    <td :title="formatStamp(card.modified)">{{ formatRelativeStamp(card.modified, now) }}</td>
                  </tr>
                </tbody>
              </table>
            </dd>
          </dl>
          <template v-if="outline.length">
            <hr class="card-outline-divider" />
            <nav class="card-outline" aria-label="Document outline">
              <MarkdownOutline :headings="outline" @navigate="navigateToHeading" />
            </nav>
          </template>
        </div>
      </aside>
    </div>
    </div>
  </Overlay>

  <DispatchDialog v-if="dispatchOpen" :card-path="clipboardPath" @close="dispatchOpen = false" />

  <Overlay
    v-if="openImage"
    place="center"
    panel-class="image-viewer"
    :label="openImage.name"
    @close="openImage = null"
    @escape="openImage = null"
  >
    <img class="image-viewer-image" :src="openImage.url" :alt="openImage.name" />
  </Overlay>
</template>

<style src="../styles/CardModal.css"></style>
