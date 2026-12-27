import {
  Component,
  Injector,
  afterNextRender,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';

import type { ExistingLoops, OptimizeResult } from '@amk/optimize/optimize';
import { computeSpcLayout } from '@amk/spc/layout';
import { applied } from '../../output/diagnostics-list/fixes/fix-diff';
import { Button } from '../../shared/button/button';
import { Modal } from '../../shared/modal/modal';
import { Toggle } from '../../shared/toggle/toggle';
import { parsing } from '../../state/draft-guard';
import { DriverStore } from '../../state/driver-store';
import { EditorRequests } from '../../state/editor-requests';
import { EditorStore } from '../../state/editor-store';
import { optimizeText } from '../../state/optimize-text';
import { Resampler, centsMessage, refusalText } from '../../state/resampler';
import { SampleStore } from '../../state/sample-store';
import { type Raisable, fillLevel, raisedTo } from '../resample/fill';
import { ResampleSlider } from '../resample/resample-slider/resample-slider';
import { SampleBudget } from '../resample/sample-budget/sample-budget';
import { plannedSize, sizeStops } from '../resample/sample-original';

/** A page of ARAM: the sample directory starts on one after the song (`layout.ts`). */
const PAGE = 0x100;

/**
 * The top bar's Finalize: the open song optimized to compile smaller, and its samples resampled into
 * the ARAM that leaves, both shown before they replace anything.
 */
@Component({
  selector: 'amk-finalize-dialog',
  imports: [Button, Modal, ResampleSlider, SampleBudget, Toggle],
  templateUrl: './finalize-dialog.html',
  host: { class: 'contents' },
})
export class FinalizeDialog {
  private readonly store = inject(EditorStore);
  private readonly drivers = inject(DriverStore);
  private readonly requests = inject(EditorRequests);
  private readonly library = inject(SampleStore);
  private readonly resampler = inject(Resampler);
  private readonly injector = inject(Injector);

  protected readonly text = {
    heading: $localize`:@@topbar.finalize.heading:topbar.finalize.heading`,
  };

  private readonly dialog = viewChild.required<Modal>('dialog');

  protected readonly existingLoops = signal<ExistingLoops>('keep');
  /** The text it was run on, and what it made of it; null before it is run or when it cannot be. */
  private readonly outcome = signal<{ source: string; result: OptimizeResult | null } | null>(null);

  protected readonly result = computed(() => this.outcome()?.result ?? null);
  protected readonly saved = computed(() => {
    const result = this.result();
    return result ? result.before - result.after : 0;
  });

  /** Whole pages the song gives back, which is all the samples after it can use. */
  protected readonly pages = computed(() => {
    const result = this.result();
    return result ? Math.ceil(result.before / PAGE) - Math.ceil(result.after / PAGE) : 0;
  });

  protected readonly percent = computed(() => {
    const result = this.result();
    return result && result.before > 0 ? Math.round((100 * this.saved()) / result.before) : 0;
  });

  /** The factor chosen here for each sample the porter or Fill has moved. */
  private readonly factors = signal<ReadonlyMap<string, number>>(new Map());
  /** Why the last Apply was refused, until something is changed. */
  protected readonly refusal = signal<string | null>(null);

  /** The song as Apply would leave it, before its samples are resampled. */
  private readonly finalText = computed(() => {
    const outcome = this.outcome();
    return outcome && (this.saved() > 0 ? outcome.result!.text : outcome.source);
  });

  /** The porter's own samples the song loads, and the bytes ARAM has for them between them. */
  private readonly loaded = computed(() => {
    const text = this.finalText();
    const driver = this.drivers.driver();
    const result = text === null ? null : this.store.compileText(text)?.result;
    if (!driver || !result?.ok || !result.data) {
      return null;
    }

    const list = result.sampleList ?? [];
    const names = new Set(list.map((name) => this.library.fileOf(name)));
    const files = this.library
      .files()
      .filter(({ source, name }) => source !== 'stock' && names.has(name))
      .flatMap(({ name, original, factor }) => (original ? [{ name, original, factor }] : []));
    const { freeBytes } = computeSpcLayout(
      driver,
      this.library.resolve(list, result.stats?.sampleGroups),
      result.data.length,
      result.stats?.echoBufferSize ?? 0,
    );
    const taken = files.reduce(
      (sum, { original, factor }) => sum + plannedSize(original, factor).bytes,
      0,
    );
    return { files, room: freeBytes + taken };
  });

  protected readonly samples = computed(() =>
    (this.loaded()?.files ?? []).map(({ name, original, factor }) => {
      const now = this.factors().get(name) ?? factor;
      return {
        name,
        original,
        factor: now,
        moved: now !== factor,
        bytes: plannedSize(original, now).bytes,
      };
    }),
  );

  protected readonly budget = computed(() => ({
    used: this.samples().reduce((sum, each) => sum + each.bytes, 0),
    available: this.loaded()?.room ?? 0,
  }));

  /**
   * What Fill would raise each sample under its level to; empty where ARAM has no room for more. A rise
   * of less than a percent is left out: it would round the song's tuning again for a block or two.
   */
  private readonly raises = computed<ReadonlyMap<string, number>>(() => {
    const samples = this.samples().map(({ name, original, factor }) => {
      const raisable: Raisable = {
        factor,
        highest: sizeStops(original).at(-1)!.factor,
        bytesAt: (at) => plannedSize(original, at).bytes,
      };
      return { name, raisable };
    });
    const level = fillLevel(
      samples.map((each) => each.raisable),
      this.budget().available,
    );
    if (level === null) {
      return new Map();
    }

    return new Map(
      samples
        .map(({ name, raisable }) => ({ name, raisable, to: raisedTo(raisable, level) }))
        .filter(
          ({ raisable: { factor, bytesAt }, to }) =>
            Math.round(to * 100) > Math.round(factor * 100) && bytesAt(to) > bytesAt(factor),
        )
        .map(({ name, to }) => [name, to]),
    );
  });

  protected readonly canFill = computed(() => this.raises().size > 0);
  protected readonly canApply = computed(
    () => this.saved() > 0 || this.samples().some((each) => each.moved),
  );

  protected setFactor(name: string, factor: number): void {
    this.refusal.set(null);
    this.factors.set(new Map(this.factors()).set(name, factor));
  }

  /** Raises the most resampled samples first, until ARAM is full. None is lowered. */
  protected fill(): void {
    this.refusal.set(null);
    this.factors.set(new Map([...this.factors(), ...this.raises()]));
  }

  open(): void {
    this.factors.set(new Map());
    this.refusal.set(null);
    this.dialog().open();
    this.run();
  }

  protected choose(loops: ExistingLoops): void {
    this.existingLoops.set(loops);
    this.run();
  }

  private run(): void {
    const source = this.store.source();
    const kit = this.store.kit();
    const result =
      kit && parsing(() => optimizeText(kit, source, 'finalize', [], this.existingLoops()));
    this.outcome.set({ source, result: result && result.before > 0 ? result : null });
  }

  protected apply(): void {
    const outcome = this.outcome();
    const current = this.store.source();
    const text = this.finalText();
    if (text === null || !this.canApply() || outcome?.source !== current) {
      return;
    }

    const plan = this.resampler.plan(text, this.factors());
    if ('refused' in plan) {
      this.refusal.set(refusalText(plan.refused));
      return;
    }

    const whole = { start: 0, end: current.length, line: 1 };
    this.requests.applyAll(
      this.saved() > 0
        ? [{ span: whole, text: applied(text, plan.edits), expect: current }]
        : plan.edits,
      null,
      false,
      true,
      plan.library.after.length > 0 ? plan.library : null,
    );
    this.dialog().close();

    const message = centsMessage(plan.cents);
    if (message) {
      // After the compile the batch asks for, which clears the status line.
      afterNextRender(() => this.store.say(message.text), { injector: this.injector });
    }
  }
}
