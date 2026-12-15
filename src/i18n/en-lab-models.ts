export const labModels = {
  'Вывод занят ({role}). Подключить провод нельзя.':
    'This pin is reserved for {role}. You cannot connect a wire here.',
  'Контакт отладчика BL702S. В лаборатории он недоступен.':
    'This BL702S debugger pin is unavailable in the lab.',
  'Линия питания {rail} в лаборатории не моделируется.':
    'The lab does not simulate the {rail} supply rail.',
  'Вывод {pin}. При нажатии на нём 0, при отпускании 1.':
    'Pin {pin} reads 0 when pressed and 1 when released.',
  'Горит при уровне 0 на выводе {pin}.': 'Lights up when pin {pin} is low.',
  'RGB-светодиод платы': 'Onboard RGB LED',
  'Красный канал на выводе {red}, зелёный на {green}, синий на {blue}. Каждый включается уровнем 0.':
    'Red uses pin {red}, green uses {green}, blue uses {blue}. Each channel is active low.',
  'Питание и подключение встроенного программатора к компьютеру.':
    'Powers the board and connects the onboard programmer to a computer.',
  'Отладчик USB-JTAG': 'USB-JTAG debugger',
  'Загружает схему в ПЛИС через USB.': 'Loads your design into the FPGA over USB.',
  'В этой микросхеме работает ваша схема. Корпус {pkg}, выводов {pins}.':
    'This chip runs your design. It has a {pkg} package with {pins} pins.',
  'Генератор 27 МГц': '27 MHz oscillator',
  'Подаёт тактовый сигнал на вывод {pin} ПЛИС.': 'Drives the FPGA clock on pin {pin}.',
  'Разъём камеры': 'Camera connector',
  'Для подключения камеры с параллельным интерфейсом DVP.':
    'For cameras with a parallel DVP interface.',
  'Разъём экрана SPI': 'SPI display connector',
  'Для подключения дисплея с интерфейсом SPI.': 'For displays with an SPI interface.',
};
