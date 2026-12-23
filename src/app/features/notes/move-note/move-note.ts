import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterNextRender,
  input,
  output,
  viewChildren,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';

/** A Folder a Note can be moved to, with its name as shown. */
export interface MoveTarget {
  id: string;
  name: string;
}

let nextId = 0;

/**
 * The Folders a Note can be moved to, listed inline under its row (ADR-0004: no popup). Picking one
 * moves the Note straight away; Esc or Cancel closes the list.
 */
@Component({
  selector: 'app-move-note',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './move-note.html',
  styleUrl: './move-note.scss',
})
export class MoveNote {
  readonly folders = input.required<readonly MoveTarget[]>();

  /** The chosen Folder's id. */
  readonly picked = output<string>();
  readonly cancelled = output<void>();

  protected readonly headingId = `move-note-heading-${nextId++}`;
  private readonly choices = viewChildren<ElementRef<HTMLButtonElement>>('choice');

  constructor() {
    afterNextRender(() => this.choices()[0]?.nativeElement.focus());
  }

  protected cancel(event: Event): void {
    event.stopPropagation();
    this.cancelled.emit();
  }
}
