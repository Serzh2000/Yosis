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
      /7 бит адреса, затем бит R\/W.*?На девятом такте передатчик отпускает SDA, а приёмник тянет SDA к нулю для ACK/iu,
      /снижает.*?вероятность сбоя.*?среднему времени между сбоями \(MTBF\)/iu,
      /addr = 0x000100\s*[-—–]+\s*ba = 0, row = 1, col = 0x00/iu,
      /4096 команд AUTO REFRESH за 64 мс.*?один запрос на 1562 такта/iu,
      /ACTIVE на фронте 0, NOP на фронте 1, READ на фронте 2/u,
      /112 адресов,\s*0x08\s*[-–]\s*0x77/u,
      /задайте cnt4 в поле «Верхний модуль»/u,
      /output reg \[3:0\] cnt.*?if \(reset\) cnt <= 4'd0/u,
      /между соседними значениями последовательности меняется ровно один бит.*?для передачи произвольного слова используют асинхронный FIFO или квитирование/iu,
      /буквы от uart_demo.*?назначьте clk на генератор 27 МГц, а tx.*?для приёма данных от компьютера нужен верхний модуль с входом rx/iu,
      /линия остаётся в нуле, пока хотя бы один выход тянет её вниз.*?проверяют SDA на каждом бите при высоком SCL.*?прочитал ноль, проигрывает арбитраж и прекращает передачу/iu,
      /первый триггер захватил единицу на фронте k, второй захватит её на k\s*\+\s*1\.?\s+На k\s*\+\s*2 панель увидит активный rst и сбросит все регистры/iu,
      /if \(rst\) en <= 0; else en <= ~en;/u,
      /if \(tick\) led <= ~led;/u,
      /монтажное И уровней \(ИЛИ[-‐]?\s*НЕ нажатий\)/u,
      /частота дискретизации строго больше 2\s*fmax.*?все отсчёты синусоиды.*?попадут в её нули/u,
      /Строго больше 6 кГц \(удвоенной наивысшей частоты\)/u,
      /замените JNZ 4 на JNZ 0 \(байт A0\)/u,
      /При выборке HLT с адреса 9 pc увеличивается до 10/u,
      /первому разрешение E\s*[·⋅]\s*a\s*2, второму E\s*[·⋅]\s*a\s*2/u,
      /PERIOD = 20 и HIGH = 5.*?на 20 тактов, высокий уровень длится 5 тактов/u,
    ],
  ],
  [
    'en',
    [
      /7 address bits followed by the R\/W bit.*?On the ninth clock pulse, the transmitter releases SDA and the receiver pulls SDA low for ACK/iu,
      /reduces the.*?probability of failure.*?mean time between failures \(MTBF\)/iu,
      /addr = 0x000100\s*[-—–]+\s*ba = 0, row = 1, col = 0x00/iu,
      /4096 AUTO REFRESH commands.*?64 ms.*?one request per 1562 clock cycles/iu,
      /ACTIVE on edge 0, NOP on edge 1, READ on edge 2/u,
      /112 addresses,\s*0x08\s*[-–]\s*0x77/u,
      /Paste the listing below into “Code” and set “Top module” to cnt4/u,
      /output reg \[3:0\] cnt.*?if \(reset\) cnt <= 4'd0/u,
      /one bit changes between adjacent values.*?to send an arbitrary word, use an asynchronous FIFO or a handshake/iu,
      /letters from uart_demo.*?assign clk to the 27 MHz oscillator and tx.*?receiving data from the computer requires a top module with an rx input/iu,
      /the line stays low while any output pulls it down.*?sample SDA on every bit while SCL is high.*?reads a 0 loses arbitration and stops transmitting/iu,
      /the first flip.flop samples a 1 on edge k, the second samples it on k\s*\+\s*1\.?\s+On k\s*\+\s*2, the panel sees rst high and resets all registers/iu,
      /if \(rst\) en <= 0; else en <= ~en;/u,
      /if \(tick\) led <= ~led;/u,
      /a wired AND of the levels \(a NOR of the presses\)/u,
      /sampling rate is strictly greater than 2\s*fmax.*?every sample of a sine wave.*?lands on a zero crossing/u,
      /Strictly greater than 6 kHz \(twice the highest frequency\)/u,
      /replace JNZ 4 with JNZ 0 \(byte A0\)/u,
      /Fetching HLT from address 9 advances pc to 10/u,
      /first gets the enable E\s*[·⋅]\s*a\s*2, the second E\s*[·⋅]\s*a\s*2/u,
      /set PERIOD = 20 and HIGH = 5.*?20 clock cycles apart, the output stays high for 5 cycles/u,
    ],
  ],
]) {
  const text = execFileSync('pdftotext', ['-enc', 'UTF-8', book('_' + edition), '-'], {
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  })
    .normalize('NFKC')
    .replace(/\s+/g, ' ');
  for (const check of checks)
    assert.ok(check.test(text), 'Digital_Design_' + edition + '.pdf: expected ' + check);
  assert.ok(!/\b3125 (?:такт|clock cycle)/u.test(text), 'Old SDRAM refresh interval');
}
console.log(
  'Textbook PDFs: SDRAM, clock-domain crossing, reset, UART, I²C, clock enable, NOR, sampling, CPU, decoder, buzzer and Russian copy verified.',
);
