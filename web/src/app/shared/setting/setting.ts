import { Component, booleanAttribute, input } from '@angular/core';

/**
 * One setting of a form: its name on the left, the one control projected into it on the right, and
 * under them what it does, where its name does not say.
 *
 * The name is the control's label, so a press on it is a press on the control. `stacked` puts a
 * control too wide to share the line under the name.
 *
 * ```html
 * <amk-setting i18n-label="@@import.share" label="import.share">
 *   <button amk-check [pressed]="share()" (click)="toggleShare()"></button>
 * </amk-setting>
 * ```
 */
@Component({
  selector: 'amk-setting',
  templateUrl: './setting.html',
  host: {
    class: 'flex flex-col',
    // The label carries it; on the host too it would be a second tooltip over the note.
    '[attr.title]': 'null',
  },
})
export class Setting {
  readonly label = input.required<string>();
  /** The long form of what it does, as a tooltip. */
  readonly title = input('');
  readonly note = input<string | null>(null);
  readonly stacked = input(false, { transform: booleanAttribute });
}
