export const primerPins: Record<string, string> = {
  'По умолчанию используется частота платы. Для внешнего такта укажите частоту источника.':
    'The default is the board clock. For an external clock, enter its frequency.',
  'Делит частоту входного такта. Выберите короткий импульс раз в период для разрешения счёта или меандр для мигания светодиода.':
    'Divides the input clock. Choose a short pulse per period to enable counting or a square wave to blink an LED.',
  'Такт платы': 'Board clock',
  'Главный такт платы для триггеров и счётчиков.': 'Main board clock for flip-flops and counters.',
  'Светодиод LED{index} светится при 1. Полярность платы учитывается автоматически.':
    'LED{index} lights up at 1. Board polarity is handled automatically.',
  '{name} не подключена. Выберите кнопку, доступную на {board}.':
    '{name} is disconnected. Choose an available button on {board}.',
  '{v1}.{name}: такт должен приходить непосредственно со входа устройства или от генератора платы. Для медленной работы используйте «Делитель частоты» и вход разрешения EN.':
    '{v1}.{name} must be driven directly by an input or the board clock. Use the clock divider and the EN input to slow the circuit down.',
  'Делит частоту такта платы для мигания с заданной частотой.':
    'Divides the board clock to blink at the selected rate.',
  'Такт {mhz} МГц': '{mhz} MHz clock',
  'Кнопка {button}': 'Button {button}',
  '{mhz} МГц → 1 Гц': '{mhz} MHz → 1 Hz',
  'Делитель частоты превращает такт платы в ровное мигание раз в секунду.':
    'The frequency divider uses the board clock to blink once per second.',
  '{mhz} МГц': '{mhz} MHz',
  'Генератор {mhz} МГц': '{mhz} MHz oscillator',
  'светится при 1': 'on at 1',
  '{pin} совмещён с {alternate}. Для управления светодиодом разрешите использование {alternate} как GPIO в настройках Gowin.':
    '{pin} doubles as {alternate}. To control the LED, enable {alternate} as GPIO in Gowin settings.',
  'Подключите внешний модуль светодиодов к разъёму J8.': 'Connect the external LED module to J8.',
  'Бит 1 выбора способа загрузки при включении питания.':
    'Bit 1 of the power-up configuration mode.',
  'Бит 2 выбора способа загрузки при включении питания.':
    'Bit 2 of the power-up configuration mode.',
  'Тактовый сигнал интерфейса конфигурации.': 'Configuration interface clock.',
  'Вход выбора микросхемы при конфигурации, активен при 0.':
    'Active-low chip select input during configuration.',
  'Выход выбора следующей микросхемы в цепочке конфигурации, активен при 0.':
    'Active-low chip select output for the next device in the configuration chain.',
  'Выбор чтения или записи при конфигурации.': 'Read/write select during configuration.',
  'Передача данных от ведущего устройства SPI к ведомому.': 'SPI controller to peripheral data.',
  'Передача данных от ведомого устройства SPI к ведущему.': 'SPI peripheral to controller data.',
  'Защита от записи при загрузке по SPI, активна при 0.':
    'Active-low write protection during SPI configuration.',
  'Тактовый сигнал шины I²C.': 'I²C clock.',
  'Линия данных шины I²C.': 'I²C data.',
  'Линия данных {n} интерфейса SPI для конфигурации.': 'SPI configuration data line {n}.',
  'PLL на {side} стороне кристалла, {role} №{n}.':
    'PLL on the {side} side of the die, {role} #{n}.',
};
