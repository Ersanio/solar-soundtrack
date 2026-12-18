/**
 * Every code that is never an error, and so may be suppressed, with what each one says.
 *
 * What it says is its own catalog entry with `…` for the values, so the words stay the ones the
 * Problems list shows. This feeds the suppression dialog's picker; the Suppress button on a row
 * works for any code that is not an error, listed here or not.
 */

import { AMK } from '@amk/core/messages/amk';
import { SST } from '@amk/core/messages/sst';
import type { Severity } from '@amk/core/types';

/** A value left out of a message. Typed as anything, since the catalogs take numbers too. */
const GAP = '…' as never;

export interface Suppressible {
  readonly code: string;
  readonly severity: Exclude<Severity, 'error'>;
  /** One line per thing the code says, where it says more than one. */
  readonly describe: () => readonly string[];
}

export const SUPPRESSIBLE: readonly Suppressible[] = [
  { code: 'AMK0100', severity: 'warning', describe: () => [AMK['0100'](GAP)] },
  { code: 'AMK0200', severity: 'warning', describe: () => [AMK['0200.length']()] },
  { code: 'AMK0201', severity: 'warning', describe: () => [AMK['0201']()] },
  { code: 'AMK0202', severity: 'warning', describe: () => [AMK['0202']()] },
  { code: 'AMK0203', severity: 'warning', describe: () => [AMK['0203']()] },
  { code: 'AMK0204', severity: 'warning', describe: () => [AMK['0204']()] },
  {
    code: 'AMK0205',
    severity: 'warning',
    describe: () => [AMK['0205.transpose'](), AMK['0205.truncated'](GAP, GAP, GAP)],
  },
  { code: 'AMK0206', severity: 'warning', describe: () => [AMK['0206']()] },
  {
    code: 'AMK0207',
    severity: 'warning',
    describe: () => [AMK['0207.am4'](), AMK['0207.amm']()],
  },
  { code: 'AMK0208', severity: 'warning', describe: () => [AMK['0208']()] },
  { code: 'AMK0209', severity: 'warning', describe: () => [AMK['0209']()] },
  { code: 'AMK0210', severity: 'warning', describe: () => [AMK['0210']()] },
  { code: 'AMK0211', severity: 'warning', describe: () => [AMK['0211']()] },
  { code: 'AMK0212', severity: 'warning', describe: () => [AMK['0212'](GAP)] },
  { code: 'AMK0213', severity: 'warning', describe: () => [AMK['0213'](GAP, GAP)] },
  { code: 'AMK0214', severity: 'warning', describe: () => [AMK['0214']()] },
  { code: 'AMK0216', severity: 'warning', describe: () => [AMK['0216']()] },
  { code: 'AMK0217', severity: 'warning', describe: () => [AMK['0217']()] },
  { code: 'AMK0218', severity: 'warning', describe: () => [AMK['0218']()] },
  { code: 'SST0500', severity: 'severe', describe: () => [SST['0500.one'](GAP, GAP, GAP)] },
  { code: 'SST0501', severity: 'severe', describe: () => [SST['0501'](GAP)] },
  { code: 'SST0510', severity: 'severe', describe: () => [SST['0510'](GAP, GAP)] },
  { code: 'SST0511', severity: 'severe', describe: () => [SST['0511'](GAP, GAP, GAP)] },
  { code: 'SST0512', severity: 'severe', describe: () => [SST['0512'](GAP, GAP)] },
  { code: 'SST0590', severity: 'info', describe: () => [SST['0590']()] },
  { code: 'SST0591', severity: 'warning', describe: () => [SST['0591'](GAP)] },
  { code: 'SST0600', severity: 'severe', describe: () => [SST['0600']()] },
  { code: 'SST0601', severity: 'severe', describe: () => [SST['0601.empty'](GAP, GAP)] },
  { code: 'SST0602', severity: 'severe', describe: () => [SST['0602.nothing']()] },
  { code: 'SST0603', severity: 'severe', describe: () => [SST['0603.depth']()] },
  {
    code: 'SST0604',
    severity: 'warning',
    describe: () => [SST['0604.breaks-tie'](GAP), SST['0604.holds'](GAP)],
  },
  {
    code: 'SST0605',
    severity: 'severe',
    describe: () => [SST['0605.tempo'](), SST['0605.fade']()],
  },
  { code: 'SST0610', severity: 'warning', describe: () => [SST['0610.vibrato']()] },
  { code: 'SST0611', severity: 'warning', describe: () => [SST['0611']()] },
  { code: 'SST0612', severity: 'severe', describe: () => [SST['0612.noise']()] },
  { code: 'SST0613', severity: 'severe', describe: () => [SST['0613.pan'](GAP)] },
  { code: 'SST0614', severity: 'severe', describe: () => [SST['0614.past-table'](GAP)] },
  { code: 'SST0620', severity: 'warning', describe: () => [SST['0620.cut'](GAP, GAP)] },
  { code: 'SST0621', severity: 'warning', describe: () => [SST['0621'](GAP)] },
  { code: 'SST0622', severity: 'severe', describe: () => [SST['0622']()] },
  { code: 'SST0630', severity: 'severe', describe: () => [SST['0630'](GAP)] },
  { code: 'SST0631', severity: 'severe', describe: () => [SST['0631'](GAP, GAP)] },
  { code: 'SST0632', severity: 'warning', describe: () => [SST['0632.sum'](GAP)] },
  { code: 'SST0633', severity: 'warning', describe: () => [SST['0633.until'](GAP, GAP)] },
  { code: 'SST0634', severity: 'warning', describe: () => [SST['0634'](GAP, GAP, GAP)] },
  { code: 'SST0640', severity: 'warning', describe: () => [SST['0640.type'](GAP)] },
  { code: 'SST0700', severity: 'warning', describe: () => [SST['0700']()] },
  { code: 'SST0701', severity: 'warning', describe: () => [SST['0701.right']()] },
  {
    code: 'SST0702',
    severity: 'severe',
    describe: () => [SST['0702.endless'](), SST['0702.restarts'](GAP), SST['0702.wraps'](GAP, GAP)],
  },
  { code: 'SST0703', severity: 'warning', describe: () => [SST['0703'](GAP)] },
  { code: 'SST0704', severity: 'warning', describe: () => [SST['0704'](GAP)] },
  {
    code: 'SST0710',
    severity: 'warning',
    describe: () => [SST['0710.lost'](GAP), SST['0710.revived'](GAP)],
  },
  { code: 'SST0711', severity: 'warning', describe: () => [SST['0711']()] },
  { code: 'SST0712', severity: 'warning', describe: () => [SST['0712'](GAP)] },
  { code: 'SST0713', severity: 'severe', describe: () => [SST['0713'](GAP, GAP)] },
  { code: 'SST0714', severity: 'severe', describe: () => [SST['0714'](GAP)] },
  { code: 'SST0720', severity: 'severe', describe: () => [SST['0720.at'](GAP, GAP)] },
  { code: 'SST0730', severity: 'warning', describe: () => [SST['0730.short'](GAP, GAP)] },
  { code: 'SST0800', severity: 'severe', describe: () => [SST['0800.high'](GAP, GAP, GAP)] },
  { code: 'SST0801', severity: 'severe', describe: () => [SST['0801.wraps'](GAP, GAP)] },
  {
    code: 'SST0802',
    severity: 'severe',
    describe: () => [SST['0802.high'](GAP, GAP, GAP, GAP)],
  },
  { code: 'SST0803', severity: 'severe', describe: () => [SST['0803.wraps'](GAP, GAP, GAP, GAP)] },
  { code: 'SST0810', severity: 'severe', describe: () => [SST['0810'](GAP)] },
  { code: 'SST0811', severity: 'warning', describe: () => [SST['0811.short'](GAP, GAP)] },
  { code: 'SST0812', severity: 'warning', describe: () => [SST['0812']()] },
];
