import { Component, input } from '@angular/core';

import { Section } from '../../../shared/section/section';
import type { ImportNote } from '../note-text';

/**
 * What the import could not take over as the file has it. It is pinned under the settings, as the
 * sidebar pins its Problems, so a note that comes or goes with a setting moves none of them.
 */
@Component({
  selector: 'amk-import-notes',
  imports: [Section],
  templateUrl: './import-notes.html',
  host: { class: 'border-edge block shrink-0 border-t empty:hidden' },
})
export class ImportNotes {
  readonly notes = input.required<readonly ImportNote[]>();
}
