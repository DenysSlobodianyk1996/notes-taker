import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { UiLanguageService } from '@core/i18n/ui-language.service';
import { FoldersService } from '@core/folders/folders.service';
import { NotesService } from '@core/notes/notes.service';
import { FormRowService } from '@core/ui/form-row.service';
import { TodayService } from '@core/ui/today.service';
import { folderLabel } from '@domain/folders';
import { Note, NoteInput, filterNotes, isOverdue, noteSummary, shortLink } from '@domain/notes';
import { injectDefaultFolderName } from '@features/folders/default-folder-name';
import { formatDueDate } from '@features/notes/due-date';
import { MoveNote, MoveTarget } from '@features/notes/move-note/move-note';
import { NoteForm } from '@features/notes/note-form/note-form';
import { ConfirmDialog } from '@shared/confirm-dialog/confirm-dialog';

/**
 * The selected Folder's Notes: header with counts, the "+" new-note row, the list (tick to
 * complete, ✎ to edit inline, move to another Folder, delete after confirming) and the empty state.
 */
@Component({
  selector: 'app-notes-view',
  imports: [TranslatePipe, NoteForm, MoveNote, ConfirmDialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './notes-view.html',
  styleUrl: './notes-view.scss',
})
export class NotesView {
  readonly folderId = input.required<string>();
  /** The Folder's name as shown (the Default folder's is translated). */
  readonly folderName = input.required<string>();

  protected readonly service = inject(NotesService);
  private readonly language = inject(UiLanguageService).current;
  /** The shared open form row; only one (Folder or Note) is open at a time. */
  private readonly row = inject(FormRowService).open;
  private readonly folders = inject(FoldersService).folders;
  private readonly defaultFolderName = injectDefaultFolderName();
  private readonly addNote = viewChild.required<ElementRef<HTMLButtonElement>>('addNote');
  private readonly today = inject(TodayService).key;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  protected readonly notes = computed(() => this.service.notesIn(this.folderId()));
  protected readonly summary = computed(() => noteSummary(this.notes()));
  /** The search text; it covers the current Folder only, so it starts empty in each Folder. */
  protected readonly query = linkedSignal({ source: this.folderId, computation: () => '' });
  /** The matching Notes, plus the one being edited, so searching never drops an open form. */
  protected readonly shown = computed(() => {
    const matches = filterNotes(this.notes(), this.query());
    const editing = this.editingId();
    if (!editing || matches.some((n) => n.id === editing)) return matches;
    return this.notes().filter((n) => n.id === editing || matches.includes(n));
  });
  protected readonly loaded = this.service.loaded;
  protected readonly creating = computed(() => this.row()?.kind === 'new-note');
  protected readonly editingId = computed(() => {
    const row = this.row();
    return row?.kind === 'edit-note' ? row.id : null;
  });
  protected readonly movingId = computed(() => {
    const row = this.row();
    return row?.kind === 'move-note' ? row.id : null;
  });
  /** Where a Note can move: every other Folder, in the sidebar's order. */
  protected readonly moveTargets = computed<MoveTarget[]>(() =>
    this.folders()
      .filter((f) => f.id !== this.folderId())
      .map((f) => ({ id: f.id, name: folderLabel(f, this.defaultFolderName()) })),
  );
  /** The Folder the last Note went to, for screen readers; cleared when the next move starts. */
  protected readonly movedTo = linkedSignal<string, string | null>({
    source: this.folderId,
    computation: () => null,
  });
  protected readonly shortLink = shortLink;
  /** The Note waiting for delete confirmation. */
  protected readonly deleting = signal<Note | null>(null);

  constructor() {
    // The page is reused across Folders: an open Note row must not follow to another Folder.
    effect(() => {
      this.folderId();
      untracked(() => {
        const kind = this.row()?.kind;
        if (kind === 'new-note' || kind === 'edit-note' || kind === 'move-note') {
          this.row.set(null);
        }
        this.deleting.set(null);
      });
    });
  }

  protected startNew(): void {
    // The new Note goes at the top of the full list, so show the full list.
    this.query.set('');
    this.row.set({ kind: 'new-note' });
  }

  protected startEdit(note: Note): void {
    this.row.set({ kind: 'edit-note', id: note.id });
  }

  protected closeForm(): void {
    const row = this.row();
    this.row.set(null);
    // Focus goes back to the button that opened the row, where the user started.
    if (row?.kind === 'edit-note') this.focusNoteButton('edit', row.id);
    if (row?.kind === 'move-note') this.focusNoteButton('move', row.id);
  }

  private focusNoteButton(action: 'edit' | 'move', id: string): void {
    afterNextRender(
      () => {
        const buttons = this.host.nativeElement.querySelectorAll<HTMLElement>(`button.${action}`);
        [...buttons].find((button) => button.dataset['noteId'] === id)?.focus();
      },
      { injector: this.injector },
    );
  }

  protected create(input: NoteInput): void {
    this.service.createNote(this.folderId(), input);
    this.closeForm();
  }

  protected update(note: Note, input: NoteInput): void {
    const changed =
      input.title !== note.title ||
      input.text !== note.text ||
      input.dueDate !== note.dueDate ||
      input.links.join('\n') !== note.links.join('\n');
    if (changed) this.service.updateNote(note.id, input);
    // An edit that no longer matches the search would vanish; show the whole Folder instead.
    if (filterNotes([{ ...note, ...input }], this.query()).length === 0) this.query.set('');
    this.closeForm();
  }

  protected toggle(note: Note, event: Event): void {
    // Leave the box as the data says; the live list re-renders it once the change lands (and keeps
    // it right if the Note vanished meanwhile).
    (event.target as HTMLInputElement).checked = note.completed;
    this.service.toggleNote(note.id);
  }

  protected toggleMove(note: Note): void {
    if (this.movingId() === note.id) return this.closeForm();
    this.movedTo.set(null);
    this.row.set({ kind: 'move-note', id: note.id });
  }

  protected move(note: Note, folderId: string): void {
    const target = this.moveTargets().find((f) => f.id === folderId);
    if (!target) return;
    this.service.moveNote(note.id, folderId);
    this.row.set(null);
    this.movedTo.set(target.name);
    // The row is gone from this Folder; keep focus in the list without scrolling it.
    this.addNote().nativeElement.focus({ preventScroll: true });
  }

  protected confirmDelete(): void {
    const note = this.deleting();
    if (note) this.service.deleteNote(note.id);
    this.deleting.set(null);
  }

  /** How a Note is named in labels and the delete dialog: its title, or the start of its text. */
  protected name(note: Note, length = 40): string {
    // Cut by characters, not UTF-16 units, so an emoji is never split.
    return note.title || Array.from(note.text).slice(0, length).join('');
  }

  protected overdue(note: Note): boolean {
    return isOverdue(note, this.today());
  }

  protected dueLabel(day: string): string {
    return formatDueDate(day, this.language());
  }
}
