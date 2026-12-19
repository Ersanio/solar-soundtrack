import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { tags } from '@lezer/highlight';

/**
 * The editor's look, entirely in terms of the theme variables in `styles.css`
 * so it cannot drift from the rest of the app: 13px mono at `leading-relaxed`,
 * `p-3` padding, `bg-surface`/`text-ink`, no wrapping, and no focus outline of
 * its own — the caret carries focus. The global `:focus-visible` rule is
 * untouched.
 */
const structure = EditorView.theme(
  {
    '&': {
      height: '100%',
      backgroundColor: 'var(--color-surface)',
      color: 'var(--color-ink)',
      fontSize: '13px',
    },
    '.cm-scroller': {
      fontFamily: 'var(--font-mono)',
      lineHeight: '1.625',
      overflow: 'auto',
    },
    '.cm-content': {
      padding: '0.75rem 0',
      caretColor: 'var(--color-accent)',
    },
    '.cm-line': { padding: '0 0.75rem' },
    '&.cm-focused': { outline: 'none' },
    '.cm-gutters': {
      backgroundColor: 'var(--color-surface)',
      color: 'var(--color-ink-muted)',
      borderRight: '1px solid var(--color-edge)',
    },
    '.cm-tooltip': {
      backgroundColor: 'var(--color-raised)',
      border: '1px solid var(--color-edge)',
      color: 'var(--color-ink)',
      fontFamily: 'var(--font-mono)',
      fontSize: '12px',
    },
    '.cm-diagnostic-error': { borderLeftColor: 'var(--color-danger)' },
    '.cm-diagnostic-warning': { borderLeftColor: 'var(--color-warn)' },
    '.cm-diagnostic-info': { borderLeftColor: 'var(--color-ink-muted)' },
    // The wavy underline colours restate the diagnostics list's severity
    // palette; the list still spells the severity out in words, so colour is
    // never the only channel.
    '.cm-lintRange-error': {
      backgroundImage: 'none',
      textDecoration: 'underline wavy var(--color-danger)',
    },
    '.cm-lintRange-warning': {
      backgroundImage: 'none',
      textDecoration: 'underline wavy var(--color-warn)',
    },
    '.cm-lintRange-warning.cm-amk-severe': { textDecorationColor: 'var(--color-severe)' },
    '.cm-lintRange-info': {
      backgroundImage: 'none',
      textDecoration: 'underline wavy var(--color-ink-muted)',
    },
    '.cm-amk-hover': { padding: '0.375rem 0.5rem', maxWidth: '28rem' },
    '.cm-amk-hover-name': { fontWeight: '600' },
    '.cm-amk-hover-args': { color: 'var(--color-ink-muted)' },
    '.cm-amk-hover-incomplete': { color: 'var(--color-warn)' },
    '.cm-amk-playhead': {
      backgroundColor: 'color-mix(in srgb, var(--color-accent) 24%, transparent)',
      borderRadius: '2px',
    },
    '.cm-amk-unreachable': {
      textDecoration: 'underline wavy var(--color-severe)',
      textDecorationSkipInk: 'none',
      textUnderlineOffset: '3px',
    },
    // What Ctrl+click would follow, under the pointer while Ctrl is held.
    '.cm-amk-link': {
      cursor: 'pointer',
      textDecoration: 'underline',
      textDecorationSkipInk: 'none',
      textUnderlineOffset: '3px',
    },
    // `drawSelection` draws the caret and the selection, so that more than one
    // can show. The focused rule is as specific as CodeMirror's own, which it
    // has to outrank.
    '.cm-cursor': { borderLeftColor: 'var(--color-accent)' },
    '.cm-selectionBackground': {
      backgroundColor: 'color-mix(in srgb, var(--color-control) 22%, transparent)',
    },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': {
      backgroundColor: 'color-mix(in srgb, var(--color-control) 38%, transparent)',
    },
    // Go to line's strip along the bottom; the find bar floats at the top and
    // draws its own box. The match the bar is on is lit, as a toggle that is
    // on is; the playhead keeps the accent to itself.
    '.cm-panels': { color: 'var(--color-ink)' },
    '.cm-panels-bottom': {
      backgroundColor: 'var(--color-raised)',
      borderTop: '1px solid var(--color-edge)',
    },
    '.cm-dialog label': { color: 'var(--color-ink-muted)', fontSize: '12px' },
    '.cm-searchMatch': {
      backgroundColor: 'color-mix(in srgb, var(--color-control) 30%, transparent)',
      outline: '1px solid color-mix(in srgb, var(--color-control) 60%, transparent)',
    },
    '.cm-searchMatch-selected': {
      backgroundColor: 'color-mix(in srgb, var(--color-lit) 45%, transparent)',
      outlineColor: 'var(--color-lit)',
    },
    // Every other copy of the selected text: an outline, so it is not taken
    // for a selection.
    '.cm-selectionMatch': {
      backgroundColor: 'transparent',
      outline: '1px solid color-mix(in srgb, var(--color-control) 70%, transparent)',
    },
  },
  { dark: true },
);

/**
 * One entry per tag named in `TOKEN_TAGS`, and every one of them on a
 * `--color-syn-*` token of its own.
 *
 * Shared with nothing, deliberately: the source's colouring is the one thing a
 * porter looks at for hours, and on the app's own palette a change to the
 * notes would move the body text with them and a change to the loop brackets
 * every severe warning. `styles.css` carries the defaults, which start out as
 * the shared tokens' own values.
 *
 * The structure above is not part of this. A gutter, a tooltip and a
 * diagnostic's underline are the editor's chrome and the app's own findings,
 * not MML, so they stay on the tokens the rest of the app uses.
 */
const highlight = HighlightStyle.define([
  { tag: tags.comment, color: 'var(--color-syn-comment)', fontStyle: 'italic' },
  { tag: tags.meta, color: 'var(--color-syn-directive)' },
  { tag: tags.labelName, color: 'var(--color-syn-channel)', fontWeight: '600' },
  { tag: tags.literal, color: 'var(--color-syn-note)' },
  { tag: tags.variableName, color: 'var(--color-syn-command)' },
  { tag: tags.bracket, color: 'var(--color-syn-loop)' },
  { tag: tags.operator, color: 'var(--color-syn-operator)' },
  { tag: tags.string, color: 'var(--color-syn-string)' },
  { tag: tags.keyword, color: 'var(--color-syn-hex)' },
  { tag: tags.number, color: 'var(--color-syn-number)' },
  { tag: tags.integer, color: 'var(--color-syn-hex-arg)' },
  { tag: tags.invalid, color: 'var(--color-syn-invalid)' },
]);

export const mmlTheme: Extension = [structure, syntaxHighlighting(highlight)];
