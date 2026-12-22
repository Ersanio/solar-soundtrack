import { Service, signal } from '@angular/core';

import { readStored, writeStored } from '../util/storage';

const STORAGE_KEY = 'solar-soundtrack.favorites';

function readFavorites(): readonly string[] {
  try {
    const stored: unknown = JSON.parse(readStored(STORAGE_KEY) ?? '[]');
    return Array.isArray(stored)
      ? [...new Set(stored.filter((each): each is string => typeof each === 'string'))]
      : [];
  } catch {
    return [];
  }
}

/**
 * The commands the porter has starred, by palette entry key and in the order they were starred.
 *
 * The inspector's star writes it and the palette's first category reads it. A key the catalogue
 * does not know is kept and drawn nowhere: what is stored is not this version's to judge.
 */
@Service()
export class Favorites {
  private readonly stored = signal(readFavorites());

  readonly keys = this.stored.asReadonly();

  toggle(key: string): void {
    this.stored.update((keys) =>
      keys.includes(key) ? keys.filter((each) => each !== key) : [...keys, key],
    );
    writeStored(STORAGE_KEY, JSON.stringify(this.stored()));
  }
}
