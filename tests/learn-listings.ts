// The listings of a book against the width of their card.
import { flattenBook, type BookDef } from '../src/learn/content/schema';

/**
 * Monospace characters that fit a listing on the narrowest screen, a phone: the card is 332 px
 * inside, and a character of its font is 7.8 px.
 */
export const CARD_COLUMNS = 42;

/** Lines wider than the card, as `page id (width) line`. */
export function wideListings(book: BookDef): string[] {
  return flattenBook(book).flatMap(({ page }) =>
    page.blocks.flatMap((block) =>
      block.kind === 'code'
        ? block.code
            .split('\n')
            .filter((line) => line.length > CARD_COLUMNS)
            .map((line) => `${page.id} (${line.length}) ${line}`)
        : [],
    ),
  );
}
