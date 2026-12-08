// The textbook as an English reader sees it: nothing left in Russian, every listing within its
// card. The texts are gathered when the modules of the content load, so the language comes first:
// the dictionary of the interface, then the textbook's own, which is loaded as a separate piece.
import test from 'node:test';
import assert from 'node:assert/strict';
// The module of the app that reads the saved language sets it as it loads; the content loads it
// too, so it must be loaded here, before the choice below.
import '../src/lib/i18n';
import { language, registerEnglish, setLanguage } from '../shared/i18n';
import { english } from '../src/i18n/en';
import { loadTextbookEnglish } from '../src/lib/i18n';
import { flattenBook, type BookDef } from '../src/learn/content/schema';
import { wideListings } from './learn-listings';

registerEnglish(english);
setLanguage('en');
await loadTextbookEnglish();
const { books } = await import('../src/learn/content/books');
// A module of the content that set the language again would make these checks look at Russian.
assert.equal(language(), 'en');

const CYRILLIC = /[А-Яа-яЁё]/;

/** Every string the textbook shows, wherever it sits: on a page, in a task, in a starter file. */
function* shown(books: BookDef[]): Generator<string> {
  for (const book of books) {
    yield book.title;
    yield book.summary;
    for (const { page, chapter, lesson } of flattenBook(book)) {
      if (chapter) yield chapter.title;
      if (lesson) yield lesson.title;
      if (page.title) yield page.title;
      for (const block of page.blocks) {
        if (block.kind === 'text') yield block.md;
        else if (block.kind === 'quiz') {
          yield block.question;
          yield* block.options;
          yield block.explain;
          yield* Object.values(block.feedback ?? {});
        } else if (block.kind === 'image') {
          yield block.alt;
          yield block.caption ?? '';
        } else if (block.kind === 'code') {
          yield block.code;
          yield block.caption ?? '';
        }
      }
      const task = page.task;
      if (!task) continue;
      yield task.text;
      if (task.kind === 'sim' || task.kind === 'circuit') {
        yield* task.hints ?? [];
        // The starter the editor opens with is translated comment by comment.
        if (task.exercise) {
          for (const item of task.exercise.cases) yield item.title;
          yield task.exercise.project.name;
          for (const file of task.exercise.project.files) yield file.content;
        }
      }
      if (task.kind === 'build') for (const item of task.checklist ?? []) yield item.text;
    }
  }
}

test('nothing of the textbook is left in Russian in English', () => {
  const left = [...new Set([...shown(books)].filter((text) => CYRILLIC.test(text)))];
  assert.deepEqual(left, []);
});

test('every listing fits its card in English', () => {
  for (const book of books) assert.deepEqual(wideListings(book), [], book.id);
});
