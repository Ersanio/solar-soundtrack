import { NgTemplateOutlet } from '@angular/common';
import {
  Component,
  type ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';

import { Button } from '../button/button';
import { IconClose } from '../icons/icon-close';

/** A form, a listing, a table with controls in its rows, or a list with a column of settings beside it. */
export type ModalSize = 'sm' | 'md' | 'lg' | 'xl';

/**
 * The window's width and how tall it may grow. The two that hold lists hang from the top, so a list
 * that opens or closes moves the footer and nothing above it; the others are centred.
 */
const FRAMES: Record<ModalSize, string> = {
  sm: 'm-auto w-96 max-h-[80vh]',
  md: 'm-auto w-[48rem] max-h-[80vh]',
  lg: 'mx-auto mt-6 mb-auto w-[58rem] max-h-[calc(100vh-3rem)]',
  xl: 'mx-auto mt-6 mb-auto w-[74rem] max-h-[calc(100vh-3rem)]',
};

/**
 * A window over the app, which nothing behind it answers until it closes.
 *
 * A native `<dialog>` opened with `showModal()`, so the top layer, the inert
 * page and Escape are the browser's. The chrome is the popover's: a heading
 * and a close button, the default slot as the body, which is what scrolls, with
 * `[modalTop]` held over it and `[modalFooter]` as a row under it. A press on the
 * backdrop closes it too. `subject` is what the window is about, such as a file's
 * name, and stands beside the heading in its own case.
 *
 * An `xl` window is laid out as the app is: the body on the left, unpadded, so
 * `amk-section`s run its whole width, and `[modalAside]` a column on its right that
 * keeps its place as the body scrolls. Under `lg` the column goes over the body and
 * the two scroll as one.
 *
 * Opened and closed by method, from the press that asks, so no state has to be
 * mirrored into the element. It opens once what that press changed is drawn, so
 * the browser finds the content's own `autofocus` to put the focus on. The host is
 * `display: contents`, so it takes no gap where it sits in a flex row.
 *
 * ```html
 * <amk-modal #setup heading="Record">
 *   …
 *   <button amk-button modalFooter (click)="setup.close()">Cancel</button>
 * </amk-modal>
 * ```
 */
@Component({
  selector: 'amk-modal',
  imports: [Button, IconClose, NgTemplateOutlet],
  templateUrl: './modal.html',
  host: { class: 'contents' },
})
export class Modal {
  private readonly injector = inject(Injector);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  readonly heading = input.required<string>();
  readonly subject = input<string | null>(null);
  /** The few facts about the subject, on the line it is named on, where there is room for them. */
  readonly detail = input('');
  readonly size = input<ModalSize>('sm');
  /** However it closed: a button, Escape or the backdrop. */
  readonly closed = output();

  protected readonly frame = computed(() => FRAMES[this.size()]);

  open(): void {
    afterNextRender(
      () => {
        const dialog = this.dialog().nativeElement;
        if (!dialog.open) {
          dialog.showModal();
        }
      },
      { injector: this.injector },
    );
  }

  close(): void {
    this.dialog().nativeElement.close();
  }

  /** A press on the dialog itself rather than on anything in it is a press on the backdrop. */
  protected onClick(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement) {
      this.close();
    }
  }
}
