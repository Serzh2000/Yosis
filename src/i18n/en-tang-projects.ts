export const enTangProjects: Record<string, string> = {
  'Выберите плату и напишите код на Verilog или SystemVerilog.':
    'Choose your board and write Verilog or SystemVerilog.',
  'Выберите модель для примера с миганием светодиодов и готовыми выводами.':
    'Select a board to blink its LEDs with the pins already assigned.',
  'Мигание светодиодов': 'Blink the LEDs',
  'Светодиоды меняют состояние каждые полсекунды.': 'The LEDs toggle every half second.',
  '13 500 000 тактов занимают полсекунды. Логический 0 включает светодиод.':
    '13,500,000 cycles take half a second. Logic 0 turns the LED on.',
  'Язык проекта': 'Project language',
  '1 RGB-светодиод': '1 RGB LED',
  '1 светодиод': '1 LED',
  'Эта заготовка рассчитана на плату {name}.': 'This template is for the {name}.',
  'Проверить схему можно в 3D-лаборатории. Для загрузки файла .fs на плату используйте Gowin Programmer.':
    'Test the circuit in the 3D lab. Use Gowin Programmer to load the .fs file onto the board.',
  'Генератор платы подключён к выводу {pin}. В .cst задан глобальный буфер BUFG.':
    'The board oscillator connects to pin {pin}. The .cst file specifies the global BUFG buffer.',
  'Проверьте схему в «Диаграммах». В разделе «Кристалл» можно собрать и скачать файл .fs.':
    'Test your circuit in Waveforms. Use Chip to build and download the .fs file.',
  'Для ПЛИС {part} нет поддерживаемой платы Tang Nano.':
    'No supported Tang Nano board uses the {part} FPGA.',
  'Выберите плату Tang Nano': 'Choose a Tang Nano board',
  'В проекте «{name}» не указана модель ПЛИС. Проверьте назначения в .cst перед сборкой.':
    'The project “{name}” does not specify the FPGA. Check the .cst pin assignments before building.',
};
