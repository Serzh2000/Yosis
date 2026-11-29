import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const book = (name) => fileURLToPath(new URL('../Digital_Design' + name + '.pdf', import.meta.url));
assert.ok(readFileSync(book('')).equals(readFileSync(book('_ru'))), 'The Russian copy differs');

for (const [edition, checks] of [
  [
    'ru',
    [
      /4096 команд AUTO REFRESH за 64 мс.*?один запрос на 1562 такта/iu,
      /между соседними значениями последовательности меняется ровно один бит.*?для передачи произвольного слова используют асинхронный FIFO или квитирование/iu,
      /буквы от uart_demo.*?назначьте clk на генератор 27 МГц, а tx.*?для приёма данных от компьютера нужен верхний модуль с входом rx/iu,
    ],
  ],
  [
    'en',
    [
      /4096 AUTO REFRESH commands.*?64 ms.*?one request per 1562 clock cycles/iu,
      /one bit changes between adjacent values.*?to send an arbitrary word, use an asynchronous FIFO or a handshake/iu,
      /letters from uart_demo.*?assign clk to the 27 MHz oscillator and tx.*?receiving data from the computer requires a top module with an rx input/iu,
    ],
  ],
]) {
  const text = execFileSync('pdftotext', ['-enc', 'UTF-8', book('_' + edition), '-'], {
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  }).replace(/\s+/g, ' ');
  for (const check of checks)
    assert.ok(check.test(text), 'Digital_Design_' + edition + '.pdf: expected ' + check);
  assert.ok(!/\b3125 (?:такт|clock cycle)/u.test(text), 'Old SDRAM refresh interval');
}
console.log('Textbook PDFs: SDRAM, clock-domain crossing, UART and Russian copy verified.');
